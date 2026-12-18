// Create, edit and delete properties for the caller's account.
// POST   { name, address, description?, airbnbIcalUrl? }
// PATCH  { id, name, address, description?, airbnbIcalUrl? }
// DELETE ?id=<property id>
//
// The account comes from the auth cookie, never from the request body, and
// edits/deletes only touch properties that account owns. Anyone who can open
// /dashboard/properties (owners and their staff, bookers included) can use it.
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { canAccess } from "@/lib/roles";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn, ownsProperty, type Account } from "@/lib/server-session";

export const dynamic = "force-dynamic";

type Fields = { name: string; address: string; description: string | null; airbnbIcalUrl: string | null };

async function authorize(req: NextRequest): Promise<Account | NextResponse> {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  if (!canAccess(account.role, "/dashboard/properties")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return account;
}

function readFields(body: Record<string, unknown>): Fields | string {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(body.name);
  const address = text(body.address);
  const airbnbIcalUrl = text(body.airbnbIcalUrl);
  if (!name) return "Property name is required.";
  if (!address) return "Address is required.";
  if (airbnbIcalUrl && !/^https?:\/\//i.test(airbnbIcalUrl)) {
    return "The Airbnb iCal link should start with https://";
  }
  return { name, address, description: text(body.description) || null, airbnbIcalUrl: airbnbIcalUrl || null };
}

// The Property table came from a Prisma schema, where ids, the iCal token and
// timestamps can be filled in by the app rather than by database defaults.
// If the database says one of those is missing, fill it in and try again.
const FILLERS: Record<string, () => string> = {
  id: () => randomUUID(),
  ourIcalToken: () => randomUUID(),
  createdAt: () => new Date().toISOString(),
  updatedAt: () => new Date().toISOString(),
};

export async function POST(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;

  const fields = readFields(await req.json().catch(() => ({})));
  if (typeof fields === "string") return NextResponse.json({ error: fields }, { status: 400 });

  const row: Record<string, unknown> = { ...fields, owner_id: account.ownerId };
  for (let attempt = 0; attempt < Object.keys(FILLERS).length + 1; attempt++) {
    const { data, error } = await supabaseAdmin.from("Property").insert(row).select().single();
    if (!error) return NextResponse.json({ property: data }, { status: 201 });

    const missing = error.message.match(/null value in column "([^"]+)"/)?.[1];
    if (!missing || !FILLERS[missing] || missing in row) {
      console.error("Could not add property:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    row[missing] = FILLERS[missing]();
  }
  return NextResponse.json({ error: "Could not add property" }, { status: 500 });
}

export async function PATCH(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;

  const body = await req.json().catch(() => ({}));
  const id = typeof body.id === "string" ? body.id : null;
  if (!(await ownsProperty(account.ownerId, id))) return notFound("Property not found");

  const fields = readFields(body);
  if (typeof fields === "string") return NextResponse.json({ error: fields }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from("Property")
    .update(fields)
    .eq("id", id)
    .eq("owner_id", account.ownerId)
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ property: data });
}

export async function DELETE(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;

  const id = req.nextUrl.searchParams.get("id");
  if (!(await ownsProperty(account.ownerId, id))) return notFound("Property not found");

  const { error } = await supabaseAdmin
    .from("Property")
    .delete()
    .eq("id", id!)
    .eq("owner_id", account.ownerId);
  if (error) {
    // Usually bookings or bills still point at it.
    const inUse = /foreign key|violates/i.test(error.message);
    return NextResponse.json(
      { error: inUse ? "This property still has bookings or bills, so it can't be deleted." : error.message },
      { status: inUse ? 409 : 500 }
    );
  }
  return NextResponse.json({ ok: true });
}
