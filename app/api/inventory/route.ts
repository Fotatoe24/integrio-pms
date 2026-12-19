// Inventory overview: stock everywhere, what's low, what units are short.
// Owners, bookers/staff and the auditor (ROUTE_ROLES); the account must have Inventory on.
//
// GET → { items, locations, properties, stock, pars, lowStock, unitShort,
//         unitsBelowPar, laundryTotal, nextCheckIn, value?, can }
//       Costs and value only for owners and the auditor.
// GET ?usage=YYYY-MM (owners and auditor) → { usage }: what was used up,
//       damaged or missing that month, its cost, and cost per stay.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isOwnerRole } from "@/lib/roles";
import { requireFeature } from "@/lib/server-session";
import { badRequest, forbidden } from "@/lib/addon-server";
import { manilaDateString } from "@/lib/manila-time";
import { allowedMovements, canSeeCosts } from "@/lib/inventory";
import { invError, loadCtx, loadPars, loadStock, withoutCost } from "@/lib/inventory-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const a = await requireFeature(req, "inventory");
  if (a.error) return a.error;
  const { ownerId, role } = a.account;
  const costs = canSeeCosts(role);

  const usage = req.nextUrl.searchParams.get("usage");
  if (usage !== null) {
    if (!costs) return forbidden("Only the owner and the auditor see supply costs.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(usage)) return badRequest("Pick a month.");
    return usageReport(ownerId, usage);
  }

  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const { items, locations, properties } = loaded.ctx;
  const [stock, pars] = await Promise.all([loadStock(ownerId), loadPars(ownerId)]);
  if (stock.error) return invError(stock.error);
  if (pars.error) return invError(pars.error);

  const storageTotal = new Map<string, number>();
  const unitQty = new Map<string, number>(); // item|unit → qty
  let laundryTotal = 0;
  let value = 0;
  const cost = new Map(items.map((i) => [i.id, i.cost_per_unit]));
  for (const s of stock.data) {
    if (s.location_kind === "STORAGE") storageTotal.set(s.item_id, (storageTotal.get(s.item_id) ?? 0) + s.qty);
    if (s.location_kind === "LAUNDRY") laundryTotal += s.qty;
    if (s.location_kind === "UNIT") unitQty.set(`${s.item_id}|${s.location_id}`, s.qty);
    value += s.qty * (cost.get(s.item_id) ?? 0);
  }

  const active = new Set(items.filter((i) => i.is_active).map((i) => i.id));
  const lowStock = items
    .filter((i) => i.is_active && i.reorder_level > 0 && (storageTotal.get(i.id) ?? 0) <= i.reorder_level)
    .map((i) => ({ itemId: i.id, storage: storageTotal.get(i.id) ?? 0, reorderLevel: i.reorder_level }));

  // Lines below par, per unit.
  const unitShort: Record<string, { itemId: string; inUnit: number; par: number }[]> = {};
  for (const p of pars.data) {
    if (!active.has(p.item_id) || p.par_qty <= 0) continue;
    const inUnit = unitQty.get(`${p.item_id}|${p.property_id}`) ?? 0;
    if (inUnit < p.par_qty) (unitShort[p.property_id] ??= []).push({ itemId: p.item_id, inUnit, par: p.par_qty });
  }

  // Next check-in per unit, so the most urgent restocks come first.
  const nextCheckIn: Record<string, string> = {};
  if (properties.length) {
    const { data: upcoming } = await supabaseAdmin
      .from("Booking")
      .select("propertyId, checkIn, guestName")
      .in(
        "propertyId",
        properties.map((p) => p.id)
      )
      .neq("status", "CANCELLED")
      .gte("checkIn", `${manilaDateString()}T00:00:00+08:00`)
      .order("checkIn", { ascending: true })
      .limit(1000);
    for (const b of upcoming ?? []) if (!nextCheckIn[b.propertyId]) nextCheckIn[b.propertyId] = b.checkIn;
  }

  return NextResponse.json({
    items: costs ? items : withoutCost(items),
    locations,
    properties,
    stock: stock.data,
    pars: pars.data,
    lowStock,
    unitShort,
    unitsBelowPar: Object.keys(unitShort).length,
    laundryTotal,
    nextCheckIn,
    today: manilaDateString(),
    ...(costs ? { value: Math.round(value * 100) / 100 } : {}),
    can: {
      seeCosts: costs,
      manage: isOwnerRole(role),
      move: allowedMovements(role),
    },
  });
}

/** Manila month bounds as timestamptz strings: [start, next month's start). */
function monthBounds(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { start: `${ym}-01T00:00:00+08:00`, end: `${next}-01T00:00:00+08:00`, prev: `${prev}-01T00:00:00+08:00` };
}

async function usageReport(ownerId: string, ym: string) {
  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const { items, properties } = loaded.ctx;
  const b = monthBounds(ym);

  const { data: moves, error } = await supabaseAdmin
    .from("InventoryMovement")
    .select("item_id, type, qty, unit_cost, createdAt")
    .eq("owner_id", ownerId)
    .in("type", ["USE", "DAMAGED", "MISSING"])
    .gte("createdAt", b.prev)
    .lt("createdAt", b.end)
    .limit(20000);
  if (error) return invError(error);

  const lines = new Map<string, { itemId: string; used: number; damaged: number; missing: number; qty: number; cost: number }>();
  let total = 0;
  let lastMonthTotal = 0;
  for (const m of moves ?? []) {
    const c = Number(m.unit_cost) * m.qty;
    if (new Date(m.createdAt) < new Date(b.start)) {
      lastMonthTotal += c;
      continue;
    }
    total += c;
    const l = lines.get(m.item_id) ?? { itemId: m.item_id, used: 0, damaged: 0, missing: 0, qty: 0, cost: 0 };
    if (m.type === "USE") l.used += m.qty;
    if (m.type === "DAMAGED") l.damaged += m.qty;
    if (m.type === "MISSING") l.missing += m.qty;
    l.qty += m.qty;
    l.cost += c;
    lines.set(m.item_id, l);
  }

  // Stays that ended this month: the base for cost per stay.
  let checkouts = 0;
  if (properties.length) {
    const { count } = await supabaseAdmin
      .from("Booking")
      .select("id", { count: "exact", head: true })
      .in(
        "propertyId",
        properties.map((p) => p.id)
      )
      .neq("status", "CANCELLED")
      .gte("checkOut", b.start)
      .lt("checkOut", b.end);
    checkouts = count ?? 0;
  }

  const itemOf = new Map(items.map((i) => [i.id, i]));
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return NextResponse.json({
    usage: {
      month: ym,
      lines: [...lines.values()]
        .map((l) => ({ ...l, cost: r2(l.cost), name: itemOf.get(l.itemId)?.name ?? "Deleted item", uom: itemOf.get(l.itemId)?.uom ?? "pcs" }))
        .sort((x, y) => y.cost - x.cost || x.name.localeCompare(y.name)),
      total: r2(total),
      lastMonthTotal: r2(lastMonthTotal),
      checkouts,
      costPerStay: checkouts ? r2(total / checkouts) : null,
    },
  });
}
