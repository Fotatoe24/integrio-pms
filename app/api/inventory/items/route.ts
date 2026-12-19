// Inventory setup (owners only): items, storerooms/laundries and par levels.
//
// GET    → { items, locations, pars, properties }
// POST   { kind: "item", name, itemKind, category?, uom?, sku?, costPerUnit?, reorderLevel?, notes? }
//        { kind: "location", locationKind: "STORAGE" | "LAUNDRY", name }
// PATCH  { kind: "item" | "location", id, ...fields, isActive? }
// PUT    { pars: [{ itemId, propertyId, parQty | null }] }   (null clears)
// DELETE ?kind=item|location&id=
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { OWNER_ROLES } from "@/lib/roles";
import { notFound, requireFeature } from "@/lib/server-session";
import { badRequest, money, text } from "@/lib/addon-server";
import { ITEM_KINDS, UOMS } from "@/lib/inventory";
import { invError, loadCtx, loadPars, loadStock, nonNegInt } from "@/lib/inventory-server";

export const dynamic = "force-dynamic";

const auth = (req: NextRequest) => requireFeature(req, "inventory", OWNER_ROLES);

export async function GET(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const [stock, pars] = await Promise.all([loadStock(ownerId), loadPars(ownerId)]);
  if (stock.error) return invError(stock.error);
  if (pars.error) return invError(pars.error);

  // Storage total per item, shown in the items list.
  const storage = new Map<string, number>();
  for (const s of stock.data) {
    if (s.location_kind === "STORAGE") storage.set(s.item_id, (storage.get(s.item_id) ?? 0) + s.qty);
  }
  const held = new Map<string, number>();
  for (const s of stock.data) {
    if (s.location_kind !== "UNIT") held.set(s.location_id, (held.get(s.location_id) ?? 0) + s.qty);
  }
  return NextResponse.json({
    items: loaded.ctx.items.map((i) => ({ ...i, storageTotal: storage.get(i.id) ?? 0 })),
    locations: loaded.ctx.locations.map((l) => ({ ...l, held: held.get(l.id) ?? 0 })),
    pars: pars.data,
    properties: loaded.ctx.properties,
  });
}

/** Item fields from a request body; only the given ones on PATCH. */
function itemFields(body: Record<string, unknown>, partial: boolean): { fields: Record<string, unknown> } | { error: string } {
  const f: Record<string, unknown> = {};
  if (!partial || "name" in body) {
    const name = text(body.name, 100);
    if (!name) return { error: "Give the item a name." };
    f.name = name;
  }
  if (!partial || "itemKind" in body) {
    if (!(ITEM_KINDS as readonly unknown[]).includes(body.itemKind)) return { error: "Choose consumable, linen or asset." };
    f.kind = body.itemKind;
  }
  if (!partial || "category" in body) f.category = text(body.category, 60) ?? "General";
  if (!partial || "uom" in body) {
    const uom = body.uom ?? "pcs";
    if (!(UOMS as readonly unknown[]).includes(uom)) return { error: "Choose a unit of measure." };
    f.uom = uom;
  }
  if (!partial || "sku" in body) f.sku = text(body.sku, 60);
  if (!partial || "costPerUnit" in body) {
    const cost = body.costPerUnit === undefined || body.costPerUnit === "" ? 0 : money(body.costPerUnit);
    if (cost === null) return { error: "Cost must be zero or more." };
    f.cost_per_unit = cost;
  }
  if (!partial || "reorderLevel" in body) {
    const level = body.reorderLevel === undefined || body.reorderLevel === "" ? 0 : nonNegInt(body.reorderLevel);
    if (level === null) return { error: "Reorder level must be a whole number, zero or more." };
    f.reorder_level = level;
  }
  if (!partial || "notes" in body) f.notes = text(body.notes, 500);
  if ("isActive" in body) {
    if (typeof body.isActive !== "boolean") return { error: "isActive must be true or false." };
    f.is_active = body.isActive;
  }
  return { fields: f };
}

export async function POST(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const body = await req.json().catch(() => ({}));

  if (body.kind === "item") {
    const parsed = itemFields(body, false);
    if ("error" in parsed) return badRequest(parsed.error);
    const { data, error } = await supabaseAdmin
      .from("InventoryItem")
      .insert({ ...parsed.fields, owner_id: ownerId })
      .select("*")
      .single();
    if (error) return invError(error);
    return NextResponse.json({ item: data }, { status: 201 });
  }

  if (body.kind === "location") {
    if (body.locationKind !== "STORAGE" && body.locationKind !== "LAUNDRY") return badRequest("Choose storage or laundry.");
    const name = text(body.name, 80);
    if (!name) return badRequest("Give the location a name.");
    const { data, error } = await supabaseAdmin
      .from("InventoryLocation")
      .insert({ owner_id: ownerId, kind: body.locationKind, name })
      .select("id, kind, name, is_active, createdAt")
      .single();
    if (error) return invError(error);
    return NextResponse.json({ location: data }, { status: 201 });
  }

  return badRequest("Unknown kind.");
}

/** Quantity held at a storeroom or laundry. */
async function heldAt(ownerId: string, locationId: string) {
  const { data, error } = await supabaseAdmin
    .from("InventoryStock")
    .select("qty")
    .eq("owner_id", ownerId)
    .eq("location_id", locationId)
    .in("location_kind", ["STORAGE", "LAUNDRY"]);
  if (error) return { error };
  return { qty: (data ?? []).reduce((t, r) => t + Number(r.qty), 0) };
}

export async function PATCH(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const body = await req.json().catch(() => ({}));
  if (typeof body.id !== "string" || !body.id) return badRequest("Missing id.");

  if (body.kind === "item") {
    const parsed = itemFields(body, true);
    if ("error" in parsed) return badRequest(parsed.error);
    if (!Object.keys(parsed.fields).length) return badRequest("Nothing to change.");
    const { data, error } = await supabaseAdmin
      .from("InventoryItem")
      .update(parsed.fields)
      .eq("id", body.id)
      .eq("owner_id", ownerId)
      .select("*")
      .maybeSingle();
    if (error) return invError(error);
    if (!data) return notFound("Item not found");
    return NextResponse.json({ item: data });
  }

  if (body.kind === "location") {
    const fields: Record<string, unknown> = {};
    if ("name" in body) {
      const name = text(body.name, 80);
      if (!name) return badRequest("Give the location a name.");
      fields.name = name;
    }
    if ("isActive" in body) {
      if (typeof body.isActive !== "boolean") return badRequest("isActive must be true or false.");
      fields.is_active = body.isActive;
    }
    if (!Object.keys(fields).length) return badRequest("Nothing to change.");
    const { data: loc, error: locError } = await supabaseAdmin
      .from("InventoryLocation")
      .select("id, name")
      .eq("id", body.id)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (locError) return invError(locError);
    if (!loc) return notFound("Location not found");
    if (fields.is_active === false) {
      const held = await heldAt(ownerId, loc.id);
      if (held.error) return invError(held.error);
      if (held.qty > 0) {
        return NextResponse.json(
          { error: `${loc.name} still holds ${held.qty} items. Move them out before deactivating it.` },
          { status: 409 }
        );
      }
    }
    const { data, error } = await supabaseAdmin
      .from("InventoryLocation")
      .update(fields)
      .eq("id", loc.id)
      .eq("owner_id", ownerId)
      .select("id, kind, name, is_active, createdAt")
      .single();
    if (error) return invError(error);
    return NextResponse.json({ location: data });
  }

  return badRequest("Unknown kind.");
}

export async function PUT(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const body = await req.json().catch(() => ({}));
  if (!Array.isArray(body.pars) || body.pars.length === 0) return badRequest("No par levels given.");
  if (body.pars.length > 5000) return badRequest("Too many par levels at once.");

  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const items = new Set(loaded.ctx.items.map((i) => i.id));
  const units = new Set(loaded.ctx.properties.map((p) => p.id));

  const upserts: { owner_id: string; item_id: string; property_id: string; par_qty: number }[] = [];
  const clears: { item_id: string; property_id: string }[] = [];
  for (const p of body.pars as Record<string, unknown>[]) {
    if (typeof p.itemId !== "string" || !items.has(p.itemId)) return badRequest("Unknown item in par levels.");
    if (typeof p.propertyId !== "string" || !units.has(p.propertyId)) return badRequest("Unknown unit in par levels.");
    if (p.parQty === null || p.parQty === "" || p.parQty === undefined) {
      clears.push({ item_id: p.itemId, property_id: p.propertyId });
      continue;
    }
    const qty = nonNegInt(p.parQty);
    if (qty === null) return badRequest("Par levels must be whole numbers, zero or more.");
    upserts.push({ owner_id: ownerId, item_id: p.itemId, property_id: p.propertyId, par_qty: qty });
  }

  if (upserts.length) {
    const { error } = await supabaseAdmin.from("InventoryPar").upsert(upserts, { onConflict: "item_id,property_id" });
    if (error) return invError(error);
  }
  for (const c of clears) {
    const { error } = await supabaseAdmin
      .from("InventoryPar")
      .delete()
      .eq("owner_id", ownerId)
      .eq("item_id", c.item_id)
      .eq("property_id", c.property_id);
    if (error) return invError(error);
  }
  const pars = await loadPars(ownerId);
  if (pars.error) return invError(pars.error);
  return NextResponse.json({ pars: pars.data, saved: upserts.length, cleared: clears.length });
}

export async function DELETE(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const kind = req.nextUrl.searchParams.get("kind");
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return badRequest("Missing id.");

  if (kind === "item") {
    const { data: item, error } = await supabaseAdmin
      .from("InventoryItem")
      .select("id")
      .eq("id", id)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (error) return invError(error);
    if (!item) return notFound("Item not found");
    const { count, error: countError } = await supabaseAdmin
      .from("InventoryMovement")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("item_id", id);
    if (countError) return invError(countError);
    if ((count ?? 0) > 0) {
      return NextResponse.json({ error: "This item has stock history. Deactivate it instead." }, { status: 409 });
    }
    const { error: delError } = await supabaseAdmin.from("InventoryItem").delete().eq("id", id).eq("owner_id", ownerId);
    if (delError) return invError(delError);
    return NextResponse.json({ ok: true });
  }

  if (kind === "location") {
    const { data: loc, error } = await supabaseAdmin
      .from("InventoryLocation")
      .select("id, kind")
      .eq("id", id)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (error) return invError(error);
    if (!loc) return notFound("Location not found");
    const [held, used] = await Promise.all([
      heldAt(ownerId, id),
      supabaseAdmin
        .from("InventoryMovement")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", ownerId)
        .or(`from_id.eq.${id},to_id.eq.${id}`),
    ]);
    if (held.error) return invError(held.error);
    if (used.error) return invError(used.error);
    if (held.qty > 0 || (used.count ?? 0) > 0) {
      return NextResponse.json({ error: "This location has stock history. Deactivate it instead." }, { status: 409 });
    }
    const { error: delError } = await supabaseAdmin.from("InventoryLocation").delete().eq("id", id).eq("owner_id", ownerId);
    if (delError) return invError(delError);
    return NextResponse.json({ ok: true });
  }

  return badRequest("Unknown kind.");
}
