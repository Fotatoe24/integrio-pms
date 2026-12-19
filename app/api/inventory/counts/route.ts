// Stock counts: someone counts one location, the owner applies the result.
// Owners, the auditor and housekeeping (ROUTE_ROLES); apply/discard are owners only.
//
// GET              → { counts, locations, properties }
// GET ?id=         → { count, lines }   expected_qty hidden from non-owners until applied
// POST  { locationKind, locationId } → { count }   409 + countId if one is already open there
// PATCH { id, action: "save", lines: [{ itemId, countedQty | null }] }   counter or owner, DRAFT only
// PATCH { id, action: "submit" | "apply" | "discard" }
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isOwnerRole } from "@/lib/roles";
import { notFound, requireFeature } from "@/lib/server-session";
import { badRequest, forbidden, text } from "@/lib/addon-server";
import { canCount } from "@/lib/inventory";
import { checkLocation, invError, loadCtx, locationName, nonNegInt, runMove, type Ctx } from "@/lib/inventory-server";

export const dynamic = "force-dynamic";

async function auth(req: NextRequest) {
  const a = await requireFeature(req, "inventory");
  if (a.error) return a;
  if (!canCount(a.account.role)) return { error: forbidden("Your role can't do stock counts.") };
  return a;
}

/** Current system quantity of each item at a location. */
async function qtyAt(ownerId: string, kind: string, id: string) {
  const { data, error } = await supabaseAdmin
    .from("InventoryStock")
    .select("item_id, qty")
    .eq("owner_id", ownerId)
    .eq("location_kind", kind)
    .eq("location_id", id);
  if (error) return { error };
  return { map: new Map((data ?? []).map((r) => [r.item_id as string, Number(r.qty)])) };
}

async function loadCount(ownerId: string, id: unknown) {
  if (typeof id !== "string" || !id) return { count: null };
  const { data, error } = await supabaseAdmin
    .from("InventoryCount")
    .select("*")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return error ? { error } : { count: data };
}

async function countLines(ownerId: string, countId: string) {
  const { data, error } = await supabaseAdmin
    .from("InventoryCountLine")
    .select("id, item_id, expected_qty, counted_qty, applied_delta")
    .eq("owner_id", ownerId)
    .eq("count_id", countId);
  return error ? { error } : { lines: data ?? [] };
}

function describe(ctx: Ctx, c: Record<string, unknown>) {
  return { ...c, locationName: locationName(ctx, c.location_kind as string, c.location_id as string) };
}

export async function GET(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId, role } = a.account;
  const owner = isOwnerRole(role);
  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const ctx = loaded.ctx;
  const id = req.nextUrl.searchParams.get("id");

  if (id) {
    const res = await loadCount(ownerId, id);
    if ("error" in res && res.error) return invError(res.error);
    if (!res.count) return notFound("Count not found");
    const c = res.count;
    const ln = await countLines(ownerId, c.id);
    if ("error" in ln && ln.error) return invError(ln.error);
    // The owner reviewing a count also sees what the system holds now.
    const now = owner && (c.status === "SUBMITTED" || c.status === "DRAFT") ? await qtyAt(ownerId, c.location_kind, c.location_id) : null;
    if (now && "error" in now && now.error) return invError(now.error);
    const blind = !owner && (c.status === "DRAFT" || c.status === "SUBMITTED");
    const itemOf = new Map(ctx.items.map((i) => [i.id, i]));
    const lines = (ln.lines ?? [])
      .map((l) => {
        const item = itemOf.get(l.item_id);
        return {
          itemId: l.item_id,
          name: item?.name ?? "Deleted item",
          kind: item?.kind ?? "CONSUMABLE",
          uom: item?.uom ?? "pcs",
          countedQty: l.counted_qty,
          appliedDelta: l.applied_delta,
          ...(blind ? {} : { expectedQty: l.expected_qty }),
          ...(now && "map" in now && now.map ? { currentQty: now.map.get(l.item_id) ?? 0 } : {}),
        };
      })
      .sort((x, y) => x.kind.localeCompare(y.kind) || x.name.localeCompare(y.name));
    return NextResponse.json({
      count: describe(ctx, c),
      lines,
      blind,
      canEdit: c.status === "DRAFT" && (owner || c.counted_by === a.account.userId),
      canApply: owner && (c.status === "SUBMITTED" || c.status === "DRAFT"),
      // Items that can still be added to the count.
      items: ctx.items.filter((i) => i.is_active).map((i) => ({ id: i.id, name: i.name, uom: i.uom, kind: i.kind })),
    });
  }

  const { data, error } = await supabaseAdmin
    .from("InventoryCount")
    .select("*")
    .eq("owner_id", ownerId)
    .order("createdAt", { ascending: false })
    .limit(100);
  if (error) return invError(error);
  const ids = (data ?? []).map((c) => c.id);
  // Lines with a difference, per count.
  const diffs = new Map<string, number>();
  if (ids.length) {
    const { data: lines } = await supabaseAdmin
      .from("InventoryCountLine")
      .select("count_id, expected_qty, counted_qty, applied_delta")
      .eq("owner_id", ownerId)
      .in("count_id", ids);
    for (const l of lines ?? []) {
      const diff = l.applied_delta !== null ? l.applied_delta !== 0 : l.counted_qty !== null && l.counted_qty !== l.expected_qty;
      if (diff) diffs.set(l.count_id, (diffs.get(l.count_id) ?? 0) + 1);
    }
  }
  return NextResponse.json({
    counts: (data ?? []).map((c) => ({ ...describe(ctx, c), differences: owner || c.status === "APPLIED" ? diffs.get(c.id) ?? 0 : null })),
    locations: ctx.locations.filter((l) => l.is_active),
    properties: ctx.properties,
  });
}

export async function POST(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId, userId, name } = a.account;
  const body = await req.json().catch(() => ({}));
  const loaded = await loadCtx(ownerId);
  if (loaded.error) return loaded.error;
  const ctx = loaded.ctx;
  const bad = checkLocation(ctx, body.locationKind, body.locationId);
  if (bad) return badRequest(bad);
  const kind = body.locationKind as string;
  const locId = body.locationId as string;

  const { data: open, error: openError } = await supabaseAdmin
    .from("InventoryCount")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("location_kind", kind)
    .eq("location_id", locId)
    .in("status", ["DRAFT", "SUBMITTED"])
    .limit(1);
  if (openError) return invError(openError);
  if (open?.length) {
    return NextResponse.json(
      { error: `${locationName(ctx, kind, locId)} already has a count in progress.`, countId: open[0].id },
      { status: 409 }
    );
  }

  const now = await qtyAt(ownerId, kind, locId);
  if ("error" in now && now.error) return invError(now.error);
  const qty = (now as { map: Map<string, number> }).map;
  let parred = new Set<string>();
  if (kind === "UNIT") {
    const { data: pars } = await supabaseAdmin.from("InventoryPar").select("item_id").eq("owner_id", ownerId).eq("property_id", locId);
    parred = new Set((pars ?? []).map((p) => p.item_id as string));
  }
  const items = ctx.items.filter((i) => i.is_active && ((qty.get(i.id) ?? 0) > 0 || parred.has(i.id)));

  const { data: count, error } = await supabaseAdmin
    .from("InventoryCount")
    .insert({
      owner_id: ownerId,
      location_kind: kind,
      location_id: locId,
      status: "DRAFT",
      notes: text(body.notes, 300),
      counted_by: userId,
      counted_by_name: name,
    })
    .select("*")
    .single();
  if (error) return invError(error);
  if (items.length) {
    const { error: linesError } = await supabaseAdmin.from("InventoryCountLine").insert(
      items.map((i) => ({ count_id: count.id, owner_id: ownerId, item_id: i.id, expected_qty: qty.get(i.id) ?? 0 }))
    );
    if (linesError) {
      await supabaseAdmin.from("InventoryCount").delete().eq("id", count.id).eq("owner_id", ownerId);
      return invError(linesError);
    }
  }
  return NextResponse.json({ count: describe(ctx, count) }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const a = await auth(req);
  if (a.error) return a.error;
  const { ownerId, role, userId, name } = a.account;
  const owner = isOwnerRole(role);
  const body = await req.json().catch(() => ({}));
  const res = await loadCount(ownerId, body.id);
  if ("error" in res && res.error) return invError(res.error);
  const c = res.count;
  if (!c) return notFound("Count not found");
  const isCounter = c.counted_by === userId;

  if (body.action === "save" || body.action === "submit") {
    if (c.status !== "DRAFT") return badRequest("This count was already submitted.");
    if (!owner && !isCounter) return forbidden("Only the person counting (or the owner) can change this count.");
  }

  if (body.action === "save") {
    if (!Array.isArray(body.lines)) return badRequest("No lines given.");
    const loaded = await loadCtx(ownerId);
    if (loaded.error) return loaded.error;
    const ln = await countLines(ownerId, c.id);
    if ("error" in ln && ln.error) return invError(ln.error);
    const existing = new Map((ln.lines ?? []).map((l) => [l.item_id as string, l]));
    let now: Map<string, number> | null = null;
    for (const raw of body.lines as Record<string, unknown>[]) {
      const itemId = raw.itemId as string;
      const item = loaded.ctx.items.find((i) => i.id === itemId);
      if (!item) return badRequest("Unknown item in the count.");
      const counted = raw.countedQty === null || raw.countedQty === "" ? null : nonNegInt(raw.countedQty);
      if (raw.countedQty !== null && raw.countedQty !== "" && counted === null) return badRequest("Counts must be whole numbers, zero or more.");
      const line = existing.get(itemId);
      if (line) {
        const { error } = await supabaseAdmin
          .from("InventoryCountLine")
          .update({ counted_qty: counted })
          .eq("id", line.id)
          .eq("owner_id", ownerId);
        if (error) return invError(error);
      } else {
        // An item added during the count: expected is what the system holds now.
        if (!item.is_active) return badRequest(`${item.name} is inactive.`);
        if (!now) {
          const q = await qtyAt(ownerId, c.location_kind, c.location_id);
          if ("error" in q && q.error) return invError(q.error);
          now = (q as { map: Map<string, number> }).map;
        }
        const { error } = await supabaseAdmin.from("InventoryCountLine").insert({
          count_id: c.id,
          owner_id: ownerId,
          item_id: itemId,
          expected_qty: now.get(itemId) ?? 0,
          counted_qty: counted,
        });
        if (error) return invError(error);
      }
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "submit") {
    const ln = await countLines(ownerId, c.id);
    if ("error" in ln && ln.error) return invError(ln.error);
    const lines = ln.lines ?? [];
    if (!lines.length) return badRequest("Add at least one item to the count.");
    const missing = lines.filter((l) => l.counted_qty === null).length;
    if (missing) return badRequest(`${missing} ${missing === 1 ? "item hasn't" : "items haven't"} been counted yet.`);
    const { data, error } = await supabaseAdmin
      .from("InventoryCount")
      .update({ status: "SUBMITTED", submitted_at: new Date().toISOString() })
      .eq("id", c.id)
      .eq("owner_id", ownerId)
      .eq("status", "DRAFT")
      .select("*")
      .maybeSingle();
    if (error) return invError(error);
    if (!data) return badRequest("This count just changed. Reload it.");
    return NextResponse.json({ count: data });
  }

  if (body.action === "discard") {
    if (!owner) return forbidden("Only the owner can discard a count.");
    if (c.status !== "DRAFT" && c.status !== "SUBMITTED") return badRequest("This count is already closed.");
    const { error } = await supabaseAdmin
      .from("InventoryCount")
      .update({ status: "DISCARDED" })
      .eq("id", c.id)
      .eq("owner_id", ownerId)
      .eq("status", c.status);
    if (error) return invError(error);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "apply") {
    if (!owner) return forbidden("Only the owner can apply a count.");
    if (c.status !== "SUBMITTED" && c.status !== "DRAFT") return badRequest("This count is already closed.");
    const loaded = await loadCtx(ownerId);
    if (loaded.error) return loaded.error;
    const ctx = loaded.ctx;
    const ln = await countLines(ownerId, c.id);
    if ("error" in ln && ln.error) return invError(ln.error);
    const lines = ln.lines ?? [];
    if (!lines.length) return badRequest("This count has no items.");
    if (lines.some((l) => l.counted_qty === null)) return badRequest("Every item needs a count before applying.");
    // The location must still be valid (e.g. not deactivated meanwhile).
    const bad = checkLocation(ctx, c.location_kind, c.location_id);
    if (bad) return badRequest(bad);

    // Claim the count first so two clicks can't apply it twice.
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from("InventoryCount")
      .update({ status: "APPLIED", applied_by: userId, applied_at: new Date().toISOString() })
      .eq("id", c.id)
      .eq("owner_id", ownerId)
      .eq("status", c.status)
      .select("id")
      .maybeSingle();
    if (claimError) return invError(claimError);
    if (!claimed) return badRequest("This count just changed. Reload it.");

    const now = await qtyAt(ownerId, c.location_kind, c.location_id);
    if ("error" in now && now.error) return invError(now.error);
    const current = (now as { map: Map<string, number> }).map;
    const adjusted: { itemId: string; name: string; delta: number }[] = [];
    const failed: { itemId: string; name: string; error: string }[] = [];
    for (const l of lines) {
      const item = ctx.items.find((i) => i.id === l.item_id);
      if (!item) continue;
      const delta = (l.counted_qty as number) - (current.get(l.item_id) ?? 0);
      if (delta !== 0) {
        const r = await runMove(ctx, {
          item,
          type: "COUNT_ADJUST",
          qty: Math.abs(delta),
          ...(delta < 0
            ? { fromKind: c.location_kind, fromId: c.location_id }
            : { toKind: c.location_kind, toId: c.location_id }),
          countId: c.id,
          reason: `Stock count ${new Date(c.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })}`,
          user: { id: userId, name },
        });
        if (!r.ok) {
          failed.push({ itemId: item.id, name: item.name, error: r.error });
          continue;
        }
        adjusted.push({ itemId: item.id, name: item.name, delta });
      }
      await supabaseAdmin.from("InventoryCountLine").update({ applied_delta: delta }).eq("id", l.id).eq("owner_id", ownerId);
    }
    return NextResponse.json({ adjusted, failed });
  }

  return badRequest("Unknown action.");
}
