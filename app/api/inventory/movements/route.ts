// Inventory movements: the log (GET) and every stock change people make (POST).
//
// GET  ?from=YYYY-MM-DD&to=&itemId=&type=&locationKind=&locationId=&userId=&page=1
//      → { movements, total, page, pageSize, people }; ?format=csv for owners/auditor.
//      Housekeeping can't read the log (they use the unit panel).
// POST { lines: [{ itemId, qty, type, fromKind?, fromId?, toKind?, toId?,
//        unitCost?, supplier?, bookingId?, reason? }], recordExpense? }
//      → { results: [{ index, ok, movementId?, error? }], warning? }
//      Lines run in order; a failed line doesn't undo earlier ones.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isOwnerRole, normalizeRole } from "@/lib/roles";
import { requireFeature } from "@/lib/server-session";
import { badRequest, forbidden, isDate, money, text } from "@/lib/addon-server";
import {
  allowedMovements,
  canSeeCosts,
  LOCATION_KINDS,
  fmtManilaTime,
  MOVEMENT_LABEL,
  MOVEMENT_RULES,
  MOVEMENT_TYPES,
  type LocationKind,
  type MovementType,
} from "@/lib/inventory";
import {
  bookingInAccount,
  checkLocation,
  invError,
  loadCtx,
  locationName,
  posInt,
  runMove,
  type Ctx,
  type ItemRow,
} from "@/lib/inventory-server";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const CSV_LIMIT = 5000;

/* ── GET: the log ──────────────────────────────────────────────── */

export async function GET(req: NextRequest) {
  const a = await requireFeature(req, "inventory");
  if (a.error) return a.error;
  const { ownerId, role } = a.account;
  if (normalizeRole(role) === "HOUSEKEEPING") return forbidden("Housekeeping uses the unit panel instead.");
  const costs = canSeeCosts(role);
  const sp = req.nextUrl.searchParams;
  const csv = sp.get("format") === "csv";
  if (csv && !costs) return forbidden("Only the owner and the auditor can export the log.");

  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const ctx = loaded.ctx;

  let q = supabaseAdmin
    .from("InventoryMovement")
    .select("*", { count: "exact" })
    .eq("owner_id", ownerId)
    .order("createdAt", { ascending: false });
  const from = sp.get("from");
  const to = sp.get("to");
  if (from && isDate(from)) q = q.gte("createdAt", `${from}T00:00:00+08:00`);
  if (to && isDate(to)) q = q.lte("createdAt", `${to}T23:59:59.999+08:00`);
  const itemId = sp.get("itemId");
  if (itemId) {
    if (!ctx.items.some((i) => i.id === itemId)) return NextResponse.json({ movements: [], total: 0, page: 1, pageSize: PAGE_SIZE, people: [] });
    q = q.eq("item_id", itemId);
  }
  const type = sp.get("type");
  if (type && (MOVEMENT_TYPES as readonly string[]).includes(type)) q = q.eq("type", type);
  const locKind = sp.get("locationKind");
  const locId = sp.get("locationId");
  if (locKind && locId) {
    // Only known kinds and this account's own location ids reach the filter string.
    const own =
      (LOCATION_KINDS as string[]).includes(locKind) &&
      (locKind === "UNIT"
        ? ctx.properties.some((p) => p.id === locId)
        : ctx.locations.some((l) => l.id === locId && l.kind === locKind));
    if (!own) {
      return NextResponse.json({ movements: [], total: 0, page: 1, pageSize: PAGE_SIZE, people: [] });
    }
    q = q.or(`and(from_kind.eq.${locKind},from_id.eq.${locId}),and(to_kind.eq.${locKind},to_id.eq.${locId})`);
  }
  const userId = sp.get("userId");
  if (userId) q = q.eq("created_by", userId);

  const page = Math.max(1, Math.floor(Number(sp.get("page")) || 1));
  q = csv ? q.range(0, CSV_LIMIT - 1) : q.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  const [{ data, error, count }, people] = await Promise.all([q, accountPeople(ownerId)]);
  if (error) return invError(error);
  const rows = data ?? [];

  // Guest names for linked stays.
  const bookingIds = [...new Set(rows.map((m) => m.bookingId).filter(Boolean))] as string[];
  const guests = new Map<string, string>();
  if (bookingIds.length) {
    const { data: bk } = await supabaseAdmin
      .from("Booking")
      .select("id, guestName, propertyId")
      .in("id", bookingIds);
    for (const b of bk ?? []) if (ctx.properties.some((p) => p.id === b.propertyId)) guests.set(b.id, b.guestName);
  }

  const itemOf = new Map(ctx.items.map((i) => [i.id, i]));
  const movements = rows.map((m) => {
    const item = itemOf.get(m.item_id);
    const out: Record<string, unknown> = {
      id: m.id,
      createdAt: m.createdAt,
      type: m.type,
      itemId: m.item_id,
      itemName: item?.name ?? "Deleted item",
      uom: item?.uom ?? "pcs",
      qty: m.qty,
      fromKind: m.from_kind,
      fromId: m.from_id,
      fromName: m.from_kind ? locationName(ctx, m.from_kind, m.from_id) : null,
      toKind: m.to_kind,
      toId: m.to_id,
      toName: m.to_kind ? locationName(ctx, m.to_kind, m.to_id) : null,
      bookingId: m.bookingId,
      guestName: m.bookingId ? guests.get(m.bookingId) ?? null : null,
      reason: m.reason,
      supplier: m.supplier,
      countId: m.count_id,
      by: m.created_by_name,
      byId: m.created_by,
    };
    if (costs) {
      out.unitCost = Number(m.unit_cost);
      out.cost = Math.round(Number(m.unit_cost) * m.qty * 100) / 100;
    }
    return out;
  });

  if (csv) return csvResponse(movements);
  return NextResponse.json({ movements, total: count ?? movements.length, page, pageSize: PAGE_SIZE, people });
}

async function accountPeople(ownerId: string) {
  const { data } = await supabaseAdmin.from("User").select("id, name").or(`id.eq.${ownerId},owner_id.eq.${ownerId}`);
  return ((data ?? []) as { id: string; name: string }[]).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

function csvResponse(rows: Record<string, unknown>[]) {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Quote, and defuse spreadsheet formulas.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const header = ["Time (Manila)", "Type", "Item", "Qty", "Unit", "From", "To", "Guest", "Reason", "Supplier", "By", "Unit cost", "Cost"];
  const lines = rows.map((m) =>
    [
      fmtManilaTime(m.createdAt as string),
      MOVEMENT_LABEL[m.type as MovementType] ?? m.type,
      m.itemName,
      m.qty,
      m.uom,
      m.fromName ?? "",
      m.toName ?? "",
      m.guestName ?? "",
      m.reason ?? "",
      m.supplier ?? "",
      m.by ?? "",
      m.unitCost ?? "",
      m.cost ?? "",
    ]
      .map(cell)
      .join(",")
  );
  return new NextResponse([header.map(cell).join(","), ...lines].join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="inventory-movements.csv"`,
    },
  });
}

/* ── POST: move stock ──────────────────────────────────────────── */

interface Line {
  item: ItemRow;
  type: Exclude<MovementType, "COUNT_ADJUST">;
  qty: number;
  fromKind: LocationKind | null;
  fromId: string | null;
  toKind: LocationKind | null;
  toId: string | null;
  unitCost: number | null;
  supplier: string | null;
  bookingId: string | null;
  reason: string | null;
}

/** A validated line, or why it can't run. */
async function readLine(ctx: Ctx, role: string, raw: Record<string, unknown>): Promise<Line | string> {
  const type = raw.type as MovementType;
  if (type === "COUNT_ADJUST") return "Count adjustments come from applying a stock count.";
  if (!(MOVEMENT_TYPES as readonly string[]).includes(type)) return "Unknown movement type.";
  if (!allowedMovements(role).includes(type)) {
    return type === "RECEIVE" ? "Only the owner can receive stock." : "Your role can't move stock.";
  }
  const rule = MOVEMENT_RULES[type as Exclude<MovementType, "COUNT_ADJUST">];

  const item = ctx.items.find((i) => i.id === raw.itemId);
  if (!item) return "Item not found.";
  if (type === "RECEIVE" && !item.is_active) return `${item.name} is inactive.`;
  const qty = posInt(raw.qty);
  if (qty === null) return "Quantity must be a whole number above zero.";

  const fromKind = rule.from ? ((raw.fromKind as LocationKind) ?? null) : null;
  const toKind = rule.to ? ((raw.toKind as LocationKind) ?? null) : null;
  const fromId = rule.from ? ((raw.fromId as string) ?? null) : null;
  const toId = rule.to ? ((raw.toId as string) ?? null) : null;
  if (!rule.from && (raw.fromKind || raw.fromId)) return `${MOVEMENT_LABEL[type]} stock doesn't come from a location.`;
  if (!rule.to && (raw.toKind || raw.toId)) return `${MOVEMENT_LABEL[type]} stock doesn't go to a location.`;
  if (rule.from) {
    if (!fromKind || !rule.from.includes(fromKind)) {
      return type === "MISSING" ? "Missing items are reported from a unit." : "Choose where it comes from.";
    }
    const bad = checkLocation(ctx, fromKind, fromId);
    if (bad) return bad;
  }
  if (rule.to) {
    if (!toKind || !rule.to.includes(toKind)) return type === "RECEIVE" ? "Received stock goes into storage." : "Choose where it goes.";
    const bad = checkLocation(ctx, toKind, toId);
    if (bad) return bad;
  }
  if (fromKind && toKind && fromKind === toKind && fromId === toId) return "From and to are the same place.";

  const reason = text(raw.reason, 300);
  if (rule.reason && !reason) return "Give a reason.";

  let bookingId: string | null = null;
  if (raw.bookingId) {
    if (!rule.booking) return "Only damaged or missing items can be linked to a stay.";
    if (typeof raw.bookingId !== "string" || !(await bookingInAccount(ctx, raw.bookingId))) return "That stay isn't in this account.";
    bookingId = raw.bookingId;
  }

  let unitCost: number | null = null;
  let supplier: string | null = null;
  if (type === "RECEIVE") {
    unitCost = raw.unitCost === undefined || raw.unitCost === null || raw.unitCost === "" ? item.cost_per_unit : money(raw.unitCost);
    if (unitCost === null) return "Unit cost must be zero or more.";
    supplier = text(raw.supplier, 120);
  }

  return { item, type: type as Line["type"], qty, fromKind, fromId, toKind, toId, unitCost, supplier, bookingId, reason };
}

export async function POST(req: NextRequest) {
  const a = await requireFeature(req, "inventory");
  if (a.error) return a.error;
  const { ownerId, role, userId, name } = a.account;
  if (allowedMovements(role).length === 0) return forbidden("Your role can't move stock.");

  const body = await req.json().catch(() => ({}));
  const rawLines = Array.isArray(body.lines) ? (body.lines as Record<string, unknown>[]) : [];
  if (rawLines.length === 0) return badRequest("Add at least one line.");
  if (rawLines.length > 200) return badRequest("Too many lines at once.");
  if (body.recordExpense && !isOwnerRole(role)) return forbidden("Only the owner can record expenses.");

  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const ctx = loaded.ctx;

  const results: { index: number; ok: boolean; movementId?: string; error?: string }[] = [];
  let failStatus = 400;
  const received: Line[] = [];
  for (let index = 0; index < rawLines.length; index++) {
    const line = await readLine(ctx, role, rawLines[index] ?? {});
    if (typeof line === "string") {
      results.push({ index, ok: false, error: line });
      if (/not found/i.test(line)) failStatus = 404;
      continue;
    }
    const res = await runMove(ctx, { ...line, user: { id: userId, name } });
    if (res.ok) {
      results.push({ index, ok: true, movementId: res.movementId });
      if (line.type === "RECEIVE") received.push(line);
    } else {
      // A missing migration fails every line the same way: stop and say so.
      if (res.status === 400 && /Supabase SQL editor/.test(res.error)) return NextResponse.json({ error: res.error }, { status: 400 });
      results.push({ index, ok: false, error: res.error });
      failStatus = res.status;
    }
  }

  // One expense for the whole delivery (only the lines that went in).
  let warning: string | undefined;
  if (body.recordExpense && received.length) {
    const amount = Math.round(received.reduce((t, l) => t + l.qty * (l.unitCost ?? 0), 0) * 100) / 100;
    const suppliers = [...new Set(received.map((l) => l.supplier).filter(Boolean))];
    const content =
      `Inventory: ${received.map((l) => `${l.qty} × ${l.item.name}`).join(", ")}` +
      (suppliers.length ? ` (${suppliers.join(", ")})` : "");
    const { error } = await supabaseAdmin
      .from("ExpenseNote")
      .insert({ owner_id: ownerId, created_by: userId, category: "supplies", amount, content: content.slice(0, 1000) });
    if (error) warning = `Stock received, but the expense couldn't be saved: ${error.message}`;
  }

  // 200 when anything moved; otherwise the (last) failure's status, e.g. 409.
  const anyOk = results.some((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  return NextResponse.json(
    { results, ...(warning ? { warning } : {}), ...(!anyOk && failed.length ? { error: failed[failed.length - 1].error } : {}) },
    { status: anyOk ? 200 : failStatus }
  );
}
