// One unit's inventory, for the housekeeping restock panel and the
// overview's "Restock to par". No costs: housekeeping never sees pesos.
//
// GET  ?propertyId= → { lines: [{ itemId, name, kind, uom, inUnit, par }],
//                       storages, laundries, lastStay, recentStays }
// POST { propertyId, action: "restock_to_par", storageId? } → { moved, short }
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { notFound, ownsProperty, requireFeature } from "@/lib/server-session";
import { badRequest, forbidden } from "@/lib/addon-server";
import { addDaysManila, manilaDateString } from "@/lib/manila-time";
import { allowedMovements } from "@/lib/inventory";
import { checkLocation, invError, loadCtx, runMove, type Ctx } from "@/lib/inventory-server";

export const dynamic = "force-dynamic";

async function unitLines(ctx: Ctx, propertyId: string) {
  const [stock, pars] = await Promise.all([
    supabaseAdmin
      .from("InventoryStock")
      .select("item_id, location_kind, location_id, qty")
      .eq("owner_id", ctx.ownerId)
      .or(`location_kind.eq.STORAGE,location_kind.eq.LAUNDRY,and(location_kind.eq.UNIT,location_id.eq.${propertyId})`),
    supabaseAdmin.from("InventoryPar").select("item_id, par_qty").eq("owner_id", ctx.ownerId).eq("property_id", propertyId),
  ]);
  if (stock.error) return { error: stock.error };
  if (pars.error) return { error: pars.error };
  const inUnit = new Map<string, number>();
  const inStorage = new Map<string, number>(); // item|storage → qty
  for (const s of stock.data ?? []) {
    if (s.location_kind === "UNIT") inUnit.set(s.item_id, s.qty);
    if (s.location_kind === "STORAGE") inStorage.set(`${s.item_id}|${s.location_id}`, s.qty);
  }
  const par = new Map((pars.data ?? []).map((p) => [p.item_id, p.par_qty as number]));
  const lines = ctx.items
    .filter((i) => i.is_active && (par.has(i.id) || (inUnit.get(i.id) ?? 0) > 0))
    .map((i) => ({ itemId: i.id, name: i.name, kind: i.kind, uom: i.uom, inUnit: inUnit.get(i.id) ?? 0, par: par.get(i.id) ?? null }))
    .sort((x, y) => x.kind.localeCompare(y.kind) || x.name.localeCompare(y.name));
  return { lines, inStorage };
}

export async function GET(req: NextRequest) {
  const a = await requireFeature(req, "inventory");
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const propertyId = req.nextUrl.searchParams.get("propertyId");
  if (!(await ownsProperty(ownerId, propertyId))) return notFound("Unit not found");

  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const ctx = loaded.ctx;
  const res = await unitLines(ctx, propertyId!);
  if ("error" in res) return invError(res.error);

  // Stays of the last 14 days, for linking damaged or missing items.
  const today = manilaDateString();
  const { data: stays } = await supabaseAdmin
    .from("Booking")
    .select("id, guestName, checkIn, checkOut, status")
    .eq("propertyId", propertyId!)
    .neq("status", "CANCELLED")
    .gte("checkOut", `${addDaysManila(today, -14)}T00:00:00+08:00`)
    .lte("checkIn", `${today}T23:59:59.999+08:00`)
    .order("checkOut", { ascending: false })
    .limit(30);
  const recentStays = (stays ?? []).map((s) => ({ id: s.id, guestName: s.guestName, checkIn: s.checkIn, checkOut: s.checkOut }));
  const manilaDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const lastStay = recentStays.find((s) => manilaDay(s.checkOut) === today) ?? null;

  const active = (kind: "STORAGE" | "LAUNDRY") =>
    ctx.locations.filter((l) => l.kind === kind && l.is_active).map((l) => ({ id: l.id, name: l.name }));
  return NextResponse.json({
    unit: ctx.properties.find((p) => p.id === propertyId),
    lines: res.lines,
    storages: active("STORAGE"),
    laundries: active("LAUNDRY"),
    lastStay,
    recentStays,
  });
}

export async function POST(req: NextRequest) {
  const a = await requireFeature(req, "inventory");
  if (a.error) return a.error;
  const { ownerId, role, userId, name } = a.account;
  if (!allowedMovements(role).includes("TRANSFER")) return forbidden("Your role can't move stock.");
  const body = await req.json().catch(() => ({}));
  if (body.action !== "restock_to_par") return badRequest("Unknown action.");
  const propertyId = typeof body.propertyId === "string" ? body.propertyId : null;
  if (!(await ownsProperty(ownerId, propertyId))) return notFound("Unit not found");

  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const ctx = loaded.ctx;
  const storageId: string | undefined =
    body.storageId || ctx.locations.find((l) => l.kind === "STORAGE" && l.is_active)?.id;
  if (!storageId) return badRequest("Add a storeroom first.");
  const bad = checkLocation(ctx, "STORAGE", storageId);
  if (bad) return badRequest(bad);

  const res = await unitLines(ctx, propertyId!);
  if ("error" in res) return invError(res.error);

  const moved: { itemId: string; name: string; qty: number; uom: string }[] = [];
  const short: { itemId: string; name: string; need: number; have: number; uom: string }[] = [];
  for (const line of res.lines) {
    if (line.par === null || line.inUnit >= line.par) continue;
    const need = line.par - line.inUnit;
    const have = res.inStorage.get(`${line.itemId}|${storageId}`) ?? 0;
    const take = Math.min(need, have);
    const item = ctx.items.find((i) => i.id === line.itemId)!;
    if (take > 0) {
      const r = await runMove(ctx, {
        item,
        type: "TRANSFER",
        qty: take,
        fromKind: "STORAGE",
        fromId: storageId,
        toKind: "UNIT",
        toId: propertyId,
        user: { id: userId, name },
      });
      if (!r.ok) {
        if (r.status === 400 && /Supabase SQL editor/.test(r.error)) return NextResponse.json({ error: r.error }, { status: 400 });
        // Someone took it meanwhile: report it as short.
        short.push({ itemId: line.itemId, name: line.name, need, have: 0, uom: line.uom });
        continue;
      }
      moved.push({ itemId: line.itemId, name: line.name, qty: take, uom: line.uom });
    }
    if (take < need) short.push({ itemId: line.itemId, name: line.name, need, have: take, uom: line.uom });
  }
  return NextResponse.json({ moved, short });
}
