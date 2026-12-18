// Restaurant POS menu, owners only.
// GET → { items }   POST { name, category, price } → { item }
// PATCH { id, name?, category?, price?, isAvailable? } → { item }   DELETE ?id= → { ok }
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { OWNER_ROLES } from "@/lib/roles";
import { notFound, requireFeature } from "@/lib/server-session";
import { badRequest, dbError, money, text } from "@/lib/addon-server";

export const dynamic = "force-dynamic";

const COLUMNS = "id, name, category, price, is_available, createdAt";

export async function GET(req: NextRequest) {
  const auth = await requireFeature(req, "pos", OWNER_ROLES);
  if (auth.error) return auth.error;

  const { data, error } = await supabaseAdmin
    .from("MenuItem")
    .select(COLUMNS)
    .eq("owner_id", auth.account.ownerId)
    .order("category")
    .order("name");
  if (error) return dbError(error);
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(req: NextRequest) {
  const auth = await requireFeature(req, "pos", OWNER_ROLES);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const name = text(body.name, 100);
  const category = text(body.category, 60) ?? "Others";
  const price = money(body.price);
  if (!name) return badRequest("Item name is required.");
  if (price === null) return badRequest("Price must be a number of 0 or more.");

  const { data, error } = await supabaseAdmin
    .from("MenuItem")
    .insert({ owner_id: auth.account.ownerId, name, category, price })
    .select(COLUMNS)
    .single();
  if (error) return dbError(error);
  return NextResponse.json({ item: data }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireFeature(req, "pos", OWNER_ROLES);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  if (typeof body.id !== "string") return badRequest("Missing item id.");

  const update: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = text(body.name, 100);
    if (!name) return badRequest("Item name is required.");
    update.name = name;
  }
  if (body.category !== undefined) update.category = text(body.category, 60) ?? "Others";
  if (body.price !== undefined) {
    const price = money(body.price);
    if (price === null) return badRequest("Price must be a number of 0 or more.");
    update.price = price;
  }
  if (body.isAvailable !== undefined) {
    if (typeof body.isAvailable !== "boolean") return badRequest("isAvailable must be true or false.");
    update.is_available = body.isAvailable;
  }
  if (Object.keys(update).length === 0) return badRequest("Nothing to change.");

  const { data, error } = await supabaseAdmin
    .from("MenuItem")
    .update(update)
    .eq("id", body.id)
    .eq("owner_id", auth.account.ownerId)
    .select(COLUMNS)
    .maybeSingle();
  if (error) return dbError(error);
  if (!data) return notFound("Menu item not found");
  return NextResponse.json({ item: data });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireFeature(req, "pos", OWNER_ROLES);
  if (auth.error) return auth.error;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return badRequest("Missing item id.");

  // Past orders keep their own copy of the name and price.
  const { data, error } = await supabaseAdmin
    .from("MenuItem")
    .delete()
    .eq("id", id)
    .eq("owner_id", auth.account.ownerId)
    .select("id");
  if (error) return dbError(error);
  if (!data?.length) return notFound("Menu item not found");
  return NextResponse.json({ ok: true });
}
