// Restaurant POS: taking orders, open tabs, payments and voids.
// Owners, bookers and staff (ROUTE_ROLES); the account must have POS on.
//
// GET   ?date=YYYY-MM-DD&status=OPEN|PAID|VOID → { menu, orders, receivers, inHouse, stats }
// POST  { items: [{ menuItemId, qty }], orderType, tableLabel?, bookingId?,
//         customerName?, discount?, notes?, pay?: { method, receiverId? } } → { order }
// PATCH { id, action: "add_items" | "pay" | "void", ... } → { order }
// PATCH { bookingId, action: "settle_room", method, receiverId? }
//       → { count, total }: pays every open tab charged to that stay
//
// Prices always come from MenuItem rows in the database, never the request.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isOwnerRole } from "@/lib/roles";
import { manilaDateString } from "@/lib/manila-time";
import { notFound, requireFeature } from "@/lib/server-session";
import {
  badRequest,
  dbError,
  forbidden,
  isDate,
  isPaymentMethod,
  manilaDayRange,
  money,
  receiversFor,
  text,
  validReceiver,
} from "@/lib/addon-server";

export const dynamic = "force-dynamic";

const ORDER_TYPES = ["DINE_IN", "TAKEOUT", "ROOM"] as const;
const STATUSES = ["OPEN", "PAID", "VOID"] as const;

interface OrderRow {
  id: string;
  order_no: number;
  status: string;
  subtotal: number;
  discount: number;
  total: number;
  [key: string]: unknown;
}
interface ItemRow {
  id: string;
  order_id: string;
  menu_item_id: string | null;
  name: string;
  unit_price: number;
  qty: number;
  line_total: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Attaches each order's line items. */
async function withItems(orders: OrderRow[]) {
  if (orders.length === 0) return { orders: [] as (OrderRow & { items: ItemRow[] })[] };
  const { data, error } = await supabaseAdmin
    .from("PosOrderItem")
    .select("id, order_id, menu_item_id, name, unit_price, qty, line_total")
    .in("order_id", orders.map((o) => o.id));
  if (error) return { error };
  const byOrder = new Map<string, ItemRow[]>();
  for (const it of (data ?? []) as ItemRow[]) {
    byOrder.set(it.order_id, [...(byOrder.get(it.order_id) ?? []), it]);
  }
  return { orders: orders.map((o) => ({ ...o, items: byOrder.get(o.id) ?? [] })) };
}

/**
 * Turns [{ menuItemId, qty }] into priced order lines using the account's
 * available menu items. Returns an error message for anything invalid.
 */
async function priceLines(
  ownerId: string,
  raw: unknown
): Promise<{ lines: Omit<ItemRow, "id" | "order_id">[] } | { error: string } | { dbError: unknown }> {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "Add at least one item." };
  if (raw.length > 100) return { error: "Too many lines in one order." };

  // Merge repeated items into one line.
  const qtyById = new Map<string, number>();
  for (const line of raw) {
    const id = line?.menuItemId;
    const qty = line?.qty;
    if (typeof id !== "string" || !id) return { error: "Each line needs a menu item." };
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) return { error: "Quantity must be a whole number from 1 to 999." };
    qtyById.set(id, (qtyById.get(id) ?? 0) + qty);
  }
  for (const qty of qtyById.values()) {
    if (qty > 999) return { error: "Quantity must be a whole number from 1 to 999." };
  }

  const { data, error } = await supabaseAdmin
    .from("MenuItem")
    .select("id, name, price")
    .eq("owner_id", ownerId)
    .eq("is_available", true)
    .in("id", [...qtyById.keys()]);
  if (error) {
    // A malformed id simply isn't on the menu.
    if ((error as { code?: string }).code === "22P02") return { error: "Some items are sold out or not on the menu." };
    return { dbError: error };
  }
  const items = data ?? [];
  if (items.length !== qtyById.size) return { error: "Some items are sold out or not on the menu." };

  return {
    lines: items.map((m) => {
      const qty = qtyById.get(m.id)!;
      const unit = Number(m.price);
      return { menu_item_id: m.id, name: m.name, unit_price: unit, qty, line_total: round2(unit * qty) };
    }),
  };
}

/** The account's booking, with its unit name, or null if it isn't theirs. */
async function accountBooking(ownerId: string, bookingId: string) {
  const { data } = await supabaseAdmin
    .from("Booking")
    .select("id, guestName, propertyId, Property(name, owner_id)")
    .eq("id", bookingId)
    .maybeSingle();
  const property = (data?.Property ?? null) as { name?: string; owner_id?: string } | null;
  if (!data || property?.owner_id !== ownerId) return null;
  return { id: data.id as string, guestName: data.guestName as string, unit: property?.name ?? null };
}

async function loadOrder(ownerId: string, id: unknown) {
  if (typeof id !== "string" || !id) return { order: null };
  const { data, error } = await supabaseAdmin
    .from("PosOrder")
    .select("*")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error && (error as { code?: string }).code !== "22P02") return { error };
  return { order: (data as OrderRow | null) ?? null };
}

async function respondWithOrder(order: OrderRow, status = 200) {
  const full = await withItems([order]);
  if ("error" in full && full.error) return dbError(full.error);
  return NextResponse.json({ order: full.orders![0] }, { status });
}

/* ── GET ───────────────────────────────────────────────────────── */

export async function GET(req: NextRequest) {
  const auth = await requireFeature(req, "pos");
  if (auth.error) return auth.error;
  const ownerId = auth.account.ownerId;

  const today = manilaDateString();
  const dateParam = req.nextUrl.searchParams.get("date");
  const date = isDate(dateParam) ? dateParam : today;
  const statusParam = req.nextUrl.searchParams.get("status");
  const range = manilaDayRange(date);
  const todayRange = manilaDayRange(today);

  let ordersQuery = supabaseAdmin
    .from("PosOrder")
    .select("*")
    .eq("owner_id", ownerId)
    .gte("createdAt", range.from)
    .lte("createdAt", range.to)
    .order("createdAt", { ascending: false });
  if (statusParam && (STATUSES as readonly string[]).includes(statusParam)) {
    ordersQuery = ordersQuery.eq("status", statusParam);
  }

  const [menu, orders, receivers, properties, paidToday, createdToday, openTabs] = await Promise.all([
    supabaseAdmin
      .from("MenuItem")
      .select("id, name, category, price, is_available")
      .eq("owner_id", ownerId)
      .order("category")
      .order("name"),
    ordersQuery,
    receiversFor(ownerId),
    supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId),
    supabaseAdmin
      .from("PosOrder")
      .select("total")
      .eq("owner_id", ownerId)
      .eq("status", "PAID")
      .gte("paidAt", todayRange.from)
      .lte("paidAt", todayRange.to),
    supabaseAdmin
      .from("PosOrder")
      .select("id")
      .eq("owner_id", ownerId)
      .neq("status", "VOID")
      .gte("createdAt", todayRange.from)
      .lte("createdAt", todayRange.to),
    supabaseAdmin.from("PosOrder").select("total").eq("owner_id", ownerId).eq("status", "OPEN"),
  ]);
  for (const r of [menu, orders, paidToday, createdToday, openTabs]) {
    if (r.error) return dbError(r.error);
  }

  const full = await withItems((orders.data ?? []) as OrderRow[]);
  if ("error" in full && full.error) return dbError(full.error);

  // Top seller among today's non-void orders.
  let topSeller: { name: string; qty: number } | null = null;
  const todayIds = (createdToday.data ?? []).map((o) => o.id as string);
  if (todayIds.length) {
    const { data: lines, error } = await supabaseAdmin
      .from("PosOrderItem")
      .select("name, qty")
      .in("order_id", todayIds);
    if (error) return dbError(error);
    const qtyByName = new Map<string, number>();
    for (const l of lines ?? []) qtyByName.set(l.name, (qtyByName.get(l.name) ?? 0) + Number(l.qty));
    for (const [name, qty] of qtyByName) if (!topSeller || qty > topSeller.qty) topSeller = { name, qty };
  }

  // Stays in-house today, for linking an order to a guest.
  const units = properties.data ?? [];
  let inHouse: { id: string; guestName: string; unit: string | null; checkIn: string; checkOut: string }[] = [];
  if (units.length) {
    const { data: stays } = await supabaseAdmin
      .from("Booking")
      .select("id, guestName, propertyId, checkIn, checkOut, status")
      .in("propertyId", units.map((u) => u.id))
      .neq("status", "CANCELLED")
      .lte("checkIn", todayRange.to)
      .gte("checkOut", todayRange.from)
      .order("checkIn");
    const unitName = new Map(units.map((u) => [u.id, u.name as string]));
    inHouse = (stays ?? []).map((s) => ({
      id: s.id,
      guestName: s.guestName,
      unit: unitName.get(s.propertyId) ?? null,
      checkIn: s.checkIn,
      checkOut: s.checkOut,
    }));
  }

  const sum = (rows: { total: unknown }[] | null) => round2((rows ?? []).reduce((t, r) => t + Number(r.total || 0), 0));
  return NextResponse.json({
    date,
    today,
    menu: menu.data ?? [],
    orders: full.orders,
    receivers,
    inHouse,
    stats: {
      salesToday: sum(paidToday.data),
      ordersToday: todayIds.length,
      openTabs: { count: openTabs.data?.length ?? 0, amount: sum(openTabs.data) },
      topSeller,
    },
  });
}

/* ── POST: new order ───────────────────────────────────────────── */

export async function POST(req: NextRequest) {
  const auth = await requireFeature(req, "pos");
  if (auth.error) return auth.error;
  const { ownerId, userId, name: userName } = auth.account;
  const body = await req.json().catch(() => ({}));

  const orderType = body.orderType ?? "DINE_IN";
  if (!(ORDER_TYPES as readonly string[]).includes(orderType)) return badRequest("Unknown order type.");

  const priced = await priceLines(ownerId, body.items);
  if ("error" in priced) return badRequest(priced.error);
  if ("dbError" in priced) return dbError(priced.dbError as { message?: string });

  let customerName = text(body.customerName, 100);
  let tableLabel = text(body.tableLabel, 60);
  let bookingId: string | null = null;
  if (body.bookingId) {
    const booking = typeof body.bookingId === "string" ? await accountBooking(ownerId, body.bookingId) : null;
    if (!booking) return badRequest("That stay isn't in this account.");
    bookingId = booking.id;
    customerName ??= booking.guestName;
    tableLabel ??= booking.unit;
  }

  let pay: { method: string; receiverId: string | null } | null = null;
  if (body.pay) {
    if (!isPaymentMethod(body.pay.method)) return badRequest("Choose a payment method.");
    if (!(await validReceiver(ownerId, body.pay.receiverId))) return badRequest("Unknown receiver.");
    pay = { method: body.pay.method, receiverId: body.pay.receiverId || null };
  }

  const subtotal = round2(priced.lines.reduce((t, l) => t + l.line_total, 0));
  const discountIn = body.discount === undefined || body.discount === "" ? 0 : money(body.discount);
  if (discountIn === null) return badRequest("Discount must be 0 or more.");
  const discount = Math.min(discountIn, subtotal);

  const row = {
    owner_id: ownerId,
    order_type: orderType,
    table_label: tableLabel,
    bookingId,
    customer_name: customerName,
    status: pay ? "PAID" : "OPEN",
    subtotal,
    discount,
    total: round2(subtotal - discount),
    payment_method: pay?.method ?? null,
    receiver_id: pay?.receiverId ?? null,
    notes: text(body.notes, 500),
    created_by: userId,
    created_by_name: userName,
    paidAt: pay ? new Date().toISOString() : null,
  };

  // Order numbers count up per account; retry if two orders race for one.
  let order: OrderRow | null = null;
  for (let attempt = 0; attempt < 4 && !order; attempt++) {
    const { data: last, error: lastError } = await supabaseAdmin
      .from("PosOrder")
      .select("order_no")
      .eq("owner_id", ownerId)
      .order("order_no", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastError) return dbError(lastError);
    const { data, error } = await supabaseAdmin
      .from("PosOrder")
      .insert({ ...row, order_no: Number(last?.order_no ?? 0) + 1 })
      .select("*")
      .single();
    if (error) {
      if ((error as { code?: string }).code === "23505" && attempt < 3) continue;
      return dbError(error);
    }
    order = data as OrderRow;
  }
  if (!order) return NextResponse.json({ error: "Could not number the order. Try again." }, { status: 409 });

  const { error: itemsError } = await supabaseAdmin
    .from("PosOrderItem")
    .insert(priced.lines.map((l) => ({ ...l, order_id: order!.id, owner_id: ownerId })));
  if (itemsError) {
    // Never leave an order without its lines.
    await supabaseAdmin.from("PosOrder").delete().eq("id", order.id).eq("owner_id", ownerId);
    return dbError(itemsError);
  }
  return respondWithOrder(order, 201);
}

/* ── PATCH: add items, pay, void ───────────────────────────────── */

export async function PATCH(req: NextRequest) {
  const auth = await requireFeature(req, "pos");
  if (auth.error) return auth.error;
  const { ownerId, role } = auth.account;
  const body = await req.json().catch(() => ({}));

  if (body.action === "settle_room") {
    if (typeof body.bookingId !== "string" || !body.bookingId) return badRequest("Missing bookingId.");
    if (!isPaymentMethod(body.method)) return badRequest("Choose a payment method.");
    if (!(await validReceiver(ownerId, body.receiverId))) return badRequest("Unknown receiver.");
    // Only this account's open tabs on that stay; paid or void ones are untouched.
    const { data, error } = await supabaseAdmin
      .from("PosOrder")
      .update({
        status: "PAID",
        payment_method: body.method,
        receiver_id: body.receiverId || null,
        paidAt: new Date().toISOString(),
      })
      .eq("owner_id", ownerId)
      .eq("bookingId", body.bookingId)
      .eq("status", "OPEN")
      .select("total");
    if (error) return dbError(error);
    if (!data?.length) return badRequest("There are no open restaurant charges on this stay.");
    const total = round2(data.reduce((t, o) => t + Number(o.total), 0));
    return NextResponse.json({ count: data.length, total });
  }

  const loaded = await loadOrder(ownerId, body.id);
  if (loaded.error) return dbError(loaded.error);
  const order = loaded.order;
  if (!order) return notFound("Order not found");

  if (body.action === "add_items") {
    if (order.status !== "OPEN") return badRequest("Only open orders can take more items.");
    const priced = await priceLines(ownerId, body.items);
    if ("error" in priced) return badRequest(priced.error);
    if ("dbError" in priced) return dbError(priced.dbError as { message?: string });

    const { error: insertError } = await supabaseAdmin
      .from("PosOrderItem")
      .insert(priced.lines.map((l) => ({ ...l, order_id: order.id, owner_id: ownerId })));
    if (insertError) return dbError(insertError);

    // Recompute from every line on the order.
    const { data: lines, error: linesError } = await supabaseAdmin
      .from("PosOrderItem")
      .select("line_total")
      .eq("order_id", order.id);
    if (linesError) return dbError(linesError);
    const subtotal = round2((lines ?? []).reduce((t, l) => t + Number(l.line_total), 0));
    const discount = Math.min(Number(order.discount || 0), subtotal);
    const { data, error } = await supabaseAdmin
      .from("PosOrder")
      .update({ subtotal, discount, total: round2(subtotal - discount) })
      .eq("id", order.id)
      .eq("owner_id", ownerId)
      .select("*")
      .single();
    if (error) return dbError(error);
    return respondWithOrder(data as OrderRow);
  }

  if (body.action === "pay") {
    if (order.status !== "OPEN") return badRequest("Only open orders can be paid.");
    if (!isPaymentMethod(body.method)) return badRequest("Choose a payment method.");
    if (!(await validReceiver(ownerId, body.receiverId))) return badRequest("Unknown receiver.");
    const { data, error } = await supabaseAdmin
      .from("PosOrder")
      .update({
        status: "PAID",
        payment_method: body.method,
        receiver_id: body.receiverId || null,
        paidAt: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("owner_id", ownerId)
      .eq("status", "OPEN")
      .select("*")
      .maybeSingle();
    if (error) return dbError(error);
    if (!data) return badRequest("This order was already paid or voided.");
    return respondWithOrder(data as OrderRow);
  }

  if (body.action === "void") {
    const reason = text(body.reason, 300);
    if (!reason) return badRequest("Give a reason for voiding.");
    if (order.status === "VOID") return badRequest("This order is already void.");
    if (order.status !== "OPEN" && !isOwnerRole(role)) {
      return forbidden("Only the owner can void a paid order.");
    }
    const { data, error } = await supabaseAdmin
      .from("PosOrder")
      .update({ status: "VOID", void_reason: reason })
      .eq("id", order.id)
      .eq("owner_id", ownerId)
      .eq("status", order.status) // unchanged since we checked who may void it
      .select("*")
      .maybeSingle();
    if (error) return dbError(error);
    if (!data) return badRequest("This order just changed. Reload and try again.");
    return respondWithOrder(data as OrderRow);
  }

  return badRequest("Unknown action.");
}
