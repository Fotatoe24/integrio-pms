// Banquet venues, owners only. (The venue list itself comes with GET /api/banquets.)
// POST { name, capacity?, baseRate?, notes? } → { venue }
// PATCH { id, name?, capacity?, baseRate?, notes?, isActive? } → { venue }
// DELETE ?id= → { ok }   (only when the venue has no events)
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { OWNER_ROLES } from "@/lib/roles";
import { notFound, requireFeature } from "@/lib/server-session";
import { badRequest, dbError, money, text } from "@/lib/addon-server";

export const dynamic = "force-dynamic";

const COLUMNS = "id, name, capacity, base_rate, notes, is_active, createdAt";

/** Venue fields from a request body; only the ones present when `partial`. */
function readVenue(body: Record<string, unknown>, partial: boolean): Record<string, unknown> | string {
  const out: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    const name = text(body.name, 100);
    if (!name) return "Venue name is required.";
    out.name = name;
  }
  if (body.capacity !== undefined) {
    if (body.capacity === null || body.capacity === "") out.capacity = null;
    else {
      const n = Number(body.capacity);
      if (!Number.isInteger(n) || n < 1 || n > 100000) return "Capacity must be a whole number of guests.";
      out.capacity = n;
    }
  }
  if (body.baseRate !== undefined) {
    if (body.baseRate === null || body.baseRate === "") out.base_rate = null;
    else {
      const rate = money(body.baseRate);
      if (rate === null) return "Base rate must be 0 or more.";
      out.base_rate = rate;
    }
  }
  if (body.notes !== undefined) out.notes = text(body.notes, 1000);
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") return "isActive must be true or false.";
    out.is_active = body.isActive;
  }
  return out;
}

export async function POST(req: NextRequest) {
  const auth = await requireFeature(req, "banquet", OWNER_ROLES);
  if (auth.error) return auth.error;

  const fields = readVenue(await req.json().catch(() => ({})), false);
  if (typeof fields === "string") return badRequest(fields);

  const { data, error } = await supabaseAdmin
    .from("BanquetVenue")
    .insert({ ...fields, owner_id: auth.account.ownerId })
    .select(COLUMNS)
    .single();
  if (error) return dbError(error);
  return NextResponse.json({ venue: data }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireFeature(req, "banquet", OWNER_ROLES);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  if (typeof body.id !== "string") return badRequest("Missing venue id.");
  const fields = readVenue(body, true);
  if (typeof fields === "string") return badRequest(fields);
  if (Object.keys(fields).length === 0) return badRequest("Nothing to change.");

  const { data, error } = await supabaseAdmin
    .from("BanquetVenue")
    .update(fields)
    .eq("id", body.id)
    .eq("owner_id", auth.account.ownerId)
    .select(COLUMNS)
    .maybeSingle();
  if (error) return dbError(error);
  if (!data) return notFound("Venue not found");
  return NextResponse.json({ venue: data });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireFeature(req, "banquet", OWNER_ROLES);
  if (auth.error) return auth.error;
  const ownerId = auth.account.ownerId;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return badRequest("Missing venue id.");

  const { data: venue, error: venueError } = await supabaseAdmin
    .from("BanquetVenue")
    .select("id")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (venueError) return dbError(venueError);
  if (!venue) return notFound("Venue not found");

  const { count, error: countError } = await supabaseAdmin
    .from("BanquetEvent")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", id)
    .eq("owner_id", ownerId);
  if (countError) return dbError(countError);
  if (count) {
    return NextResponse.json(
      { error: "This venue has events, so it can't be deleted. Deactivate it instead." },
      { status: 409 }
    );
  }

  const { error } = await supabaseAdmin.from("BanquetVenue").delete().eq("id", id).eq("owner_id", ownerId);
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}
