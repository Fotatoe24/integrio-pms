// Create, edit and delete properties for the caller's account.
// POST   { name, address, description?, airbnbIcalUrl? }
// PATCH  { id, name, address, description?, airbnbIcalUrl? }
// PATCH  { id, autoSyncEnabled }      (owners: switch iCal auto-sync)
// DELETE ?id=<property id>
//
// The account comes from the auth cookie, never from the request body, and
// edits/deletes only touch properties that account owns. Anyone who can open
// /dashboard/properties (owners and their staff, bookers included) can edit a
// unit, but only owners can add or delete one.
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { canAccess, isOwnerRole } from "@/lib/roles";
import { icalUrlProblem } from "@/lib/ical-url";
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

function ownersOnly(account: Account, action: string): NextResponse | null {
  if (isOwnerRole(account.role)) return null;
  return NextResponse.json({ error: `Only the owner can ${action} units.` }, { status: 403 });
}

function readFields(body: Record<string, unknown>): Fields | string {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(body.name);
  const address = text(body.address);
  const airbnbIcalUrl = text(body.airbnbIcalUrl);
  if (!name) return "Unit name is required.";
  if (!address) return "Address is required.";
  if (airbnbIcalUrl) {
    const problem = icalUrlProblem(airbnbIcalUrl);
    if (problem) return problem;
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
  const denied = ownersOnly(account, "add");
  if (denied) return denied;

  const fields = readFields(await req.json().catch(() => ({})));
  if (typeof fields === "string") return NextResponse.json({ error: fields }, { status: 400 });

  const row: Record<string, unknown> = { ...fields, owner_id: account.ownerId };
  for (let attempt = 0; attempt < Object.keys(FILLERS).length + 1; attempt++) {
    const { data, error } = await supabaseAdmin.from("Property").insert(row).select().single();
    if (!error) return NextResponse.json({ property: data }, { status: 201 });

    const missing = error.message.match(/null value in column "([^"]+)"/)?.[1];
    if (!missing || !FILLERS[missing] || missing in row) {
      console.error("Could not add unit:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    row[missing] = FILLERS[missing]();
  }
  return NextResponse.json({ error: "Could not add unit" }, { status: 500 });
}

export async function PATCH(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;

  const body = await req.json().catch(() => ({}));
  const id = typeof body.id === "string" ? body.id : null;
  if (!(await ownsProperty(account.ownerId, id))) return notFound("Unit not found");

  // Auto-sync switch from Settings.
  if (typeof body.autoSyncEnabled === "boolean" && body.name === undefined) {
    if (!isOwnerRole(account.role)) return NextResponse.json({ error: "Only owners can change sync settings." }, { status: 403 });
    const { error } = await supabaseAdmin
      .from("Property")
      .update({ autoSyncEnabled: body.autoSyncEnabled })
      .eq("id", id)
      .eq("owner_id", account.ownerId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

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
  const denied = ownersOnly(account, "delete");
  if (denied) return denied;

  const id = req.nextUrl.searchParams.get("id");
  if (!(await ownsProperty(account.ownerId, id))) return notFound("Unit not found");

  const { error } = await supabaseAdmin
    .from("Property")
    .delete()
    .eq("id", id!)
    .eq("owner_id", account.ownerId);
  if (error) {
    // Usually bookings or bills still point at it.
    const inUse = /foreign key|violates/i.test(error.message);
    return NextResponse.json(
      { error: inUse ? "This unit still has bookings or bills, so it can't be deleted." : error.message },
      { status: inUse ? 409 : 500 }
    );
  }
  return NextResponse.json({ ok: true });
}
