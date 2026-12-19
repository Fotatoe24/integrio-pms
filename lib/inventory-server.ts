// Server-only helpers for the Inventory API routes. Every read is scoped to
// one account, and every stock change goes through the inventory_move()
// database function, after the checks it relies on its caller to make.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { dbError } from "@/lib/addon-server";
import { INVENTORY_MIGRATION, fmtQty, type LocationKind, type MovementType } from "@/lib/inventory";

type DbErr = { code?: string; message?: string } | null | undefined;

/** dbError() pointing at the Inventory migration. */
export function invError(error: DbErr) {
  return dbError(error, INVENTORY_MIGRATION);
}

export interface ItemRow {
  id: string;
  owner_id: string;
  name: string;
  kind: "CONSUMABLE" | "LINEN" | "ASSET";
  category: string;
  uom: string;
  sku: string | null;
  cost_per_unit: number;
  reorder_level: number;
  is_active: boolean;
  notes: string | null;
  createdAt: string;
}

export interface LocationRow {
  id: string;
  kind: "STORAGE" | "LAUNDRY";
  name: string;
  is_active: boolean;
  createdAt?: string;
}

export interface StockRow {
  item_id: string;
  location_kind: LocationKind;
  location_id: string;
  qty: number;
}

export interface ParRow {
  item_id: string;
  property_id: string;
  par_qty: number;
}

export interface Ctx {
  ownerId: string;
  items: ItemRow[];
  locations: LocationRow[];
  properties: { id: string; name: string }[];
}

type Loaded<T> = { data: T; error?: never } | { data?: never; error: { code?: string; message?: string } };

export async function loadItems(ownerId: string): Promise<Loaded<ItemRow[]>> {
  const { data, error } = await supabaseAdmin
    .from("InventoryItem")
    .select("*")
    .eq("owner_id", ownerId)
    .order("name", { ascending: true });
  if (error) return { error };
  return { data: (data ?? []).map((i) => ({ ...i, cost_per_unit: Number(i.cost_per_unit) })) as ItemRow[] };
}

/**
 * The account's storerooms and laundries. An account with none yet gets
 * "Main storage" and "Laundry", so there is always somewhere to put stock.
 */
export async function loadLocations(ownerId: string): Promise<Loaded<LocationRow[]>> {
  const read = () =>
    supabaseAdmin
      .from("InventoryLocation")
      .select("id, kind, name, is_active, createdAt")
      .eq("owner_id", ownerId)
      .order("createdAt", { ascending: true });
  const { data, error } = await read();
  if (error) return { error };
  if ((data ?? []).length > 0) return { data: data as LocationRow[] };
  const { error: insertError } = await supabaseAdmin.from("InventoryLocation").insert([
    { owner_id: ownerId, kind: "STORAGE", name: "Main storage" },
    { owner_id: ownerId, kind: "LAUNDRY", name: "Laundry" },
  ]);
  if (insertError) return { error: insertError };
  const again = await read();
  if (again.error) return { error: again.error };
  return { data: (again.data ?? []) as LocationRow[] };
}

export async function loadProperties(ownerId: string) {
  const { data } = await supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name");
  return (data ?? []) as { id: string; name: string }[];
}

/** Items, locations and units of one account, or a ready-to-return error. */
export async function loadCtx(ownerId: string): Promise<{ ctx: Ctx; error?: never } | { ctx?: never; error: NextResponse }> {
  const [items, locations, properties] = await Promise.all([
    loadItems(ownerId),
    loadLocations(ownerId),
    loadProperties(ownerId),
  ]);
  if (items.error) return { error: invError(items.error) };
  if (locations.error) return { error: invError(locations.error) };
  return { ctx: { ownerId, items: items.data, locations: locations.data, properties } };
}

export async function loadStock(ownerId: string): Promise<Loaded<StockRow[]>> {
  const { data, error } = await supabaseAdmin
    .from("InventoryStock")
    .select("item_id, location_kind, location_id, qty")
    .eq("owner_id", ownerId);
  if (error) return { error };
  return { data: (data ?? []) as StockRow[] };
}

export async function loadPars(ownerId: string): Promise<Loaded<ParRow[]>> {
  const { data, error } = await supabaseAdmin
    .from("InventoryPar")
    .select("item_id, property_id, par_qty")
    .eq("owner_id", ownerId);
  if (error) return { error };
  return { data: (data ?? []) as ParRow[] };
}

/* ── Locations ─────────────────────────────────────────────────── */

export function locationName(ctx: Ctx, kind: string | null, id: string | null) {
  if (!kind || !id) return "—";
  if (kind === "UNIT") return ctx.properties.find((p) => p.id === id)?.name ?? "Unit";
  return ctx.locations.find((l) => l.id === id)?.name ?? (kind === "LAUNDRY" ? "Laundry" : "Storage");
}

/**
 * Null when kind/id is a location of this account (an active storeroom or
 * laundry of that kind, or one of its units), otherwise why not.
 */
export function checkLocation(ctx: Ctx, kind: unknown, id: unknown): string | null {
  if (kind !== "STORAGE" && kind !== "LAUNDRY" && kind !== "UNIT") return "Choose a location.";
  if (typeof id !== "string" || !id) return "Choose a location.";
  if (kind === "UNIT") return ctx.properties.some((p) => p.id === id) ? null : "That unit isn't in this account.";
  const loc = ctx.locations.find((l) => l.id === id && l.kind === kind);
  if (!loc) return `That ${kind === "STORAGE" ? "storeroom" : "laundry"} isn't in this account.`;
  if (!loc.is_active) return `${loc.name} is inactive.`;
  return null;
}

/** Whether a booking belongs to one of the account's units. */
export async function bookingInAccount(ctx: Ctx, bookingId: string) {
  const { data } = await supabaseAdmin.from("Booking").select("id, propertyId").eq("id", bookingId).maybeSingle();
  return !!data && ctx.properties.some((p) => p.id === data.propertyId);
}

/* ── Moving stock ──────────────────────────────────────────────── */

export interface MoveInput {
  item: ItemRow;
  type: MovementType;
  qty: number;
  fromKind?: LocationKind | null;
  fromId?: string | null;
  toKind?: LocationKind | null;
  toId?: string | null;
  unitCost?: number | null;
  supplier?: string | null;
  bookingId?: string | null;
  countId?: string | null;
  reason?: string | null;
  user: { id: string; name: string };
}

export type MoveResult = { ok: true; movementId: string } | { ok: false; status: number; error: string };

/**
 * Runs one movement through inventory_move(). The caller must already have
 * checked the item, locations, role and booking against the account.
 */
export async function runMove(ctx: Ctx, m: MoveInput): Promise<MoveResult> {
  const { data, error } = await supabaseAdmin.rpc("inventory_move", {
    p_owner: ctx.ownerId,
    p_item: m.item.id,
    p_type: m.type,
    p_qty: m.qty,
    p_from_kind: m.fromKind ?? null,
    p_from_id: m.fromId ?? null,
    p_to_kind: m.toKind ?? null,
    p_to_id: m.toId ?? null,
    p_unit_cost: m.unitCost ?? null,
    p_supplier: m.supplier ?? null,
    p_booking: m.bookingId ?? null,
    p_count: m.countId ?? null,
    p_reason: m.reason ?? null,
    p_user: m.user.id,
    p_user_name: m.user.name,
  });
  if (!error) return { ok: true, movementId: data as string };

  const message = error.message ?? "";
  const short = /INSUFFICIENT_STOCK:(\d+)/.exec(message);
  if (short) {
    return {
      ok: false,
      status: 409,
      error: `Only ${fmtQty(Number(short[1]), m.item.uom)} of ${m.item.name} at ${locationName(ctx, m.fromKind ?? null, m.fromId ?? null)}.`,
    };
  }
  if (/ITEM_NOT_FOUND/.test(message)) return { ok: false, status: 404, error: "Item not found." };
  if (/INVALID_QTY/.test(message)) return { ok: false, status: 400, error: "Quantity must be a whole number above zero." };
  if (/NO_LOCATION/.test(message)) return { ok: false, status: 400, error: "Choose where the stock comes from or goes to." };
  const res = invError(error);
  const body = (await res.json()) as { error: string };
  return { ok: false, status: res.status, error: body.error };
}

/** A whole number from 1 up to 100,000, or null. */
export function posInt(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 100_000 ? n : null;
}

/** A whole number from 0 up to 100,000, or null. */
export function nonNegInt(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 100_000 ? n : null;
}

/** Items without their cost, for roles that never see pesos. */
export function withoutCost<T extends { cost_per_unit?: unknown }>(rows: T[]): Omit<T, "cost_per_unit">[] {
  return rows.map((row) => {
    const copy = { ...row };
    delete copy.cost_per_unit;
    return copy;
  });
}
