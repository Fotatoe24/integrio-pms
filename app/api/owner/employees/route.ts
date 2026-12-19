// Staff sign-in access for the caller's account.
//   PATCH  { id, action: "revoke" | "reactivate" }
//   DELETE ?id=<user id>             (removes the login for good)
// Only people in the account, and never the account owner or yourself.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn, type Account } from "@/lib/server-session";

export const dynamic = "force-dynamic";

async function staffMember(account: Account, id: unknown) {
  if (typeof id !== "string" || !id || id === account.ownerId || id === account.userId) return null;
  const { data } = await supabaseAdmin
    .from("User")
    .select("id, name, status")
    .eq("id", id)
    .eq("owner_id", account.ownerId)
    .maybeSingle();
  return data;
}

export async function PATCH(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const body = await req.json().catch(() => ({}));
  const member = await staffMember(account, body.id);
  if (!member) return notFound("Staff member not found");
  const status = body.action === "revoke" ? "revoked" : body.action === "reactivate" ? "active" : null;
  if (!status) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  if (status === "active" && member.status === "invited") {
    return NextResponse.json({ error: `${member.name} hasn't accepted the invite yet.` }, { status: 409 });
  }
  const { error } = await supabaseAdmin.from("User").update({ status }).eq("id", member.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, status });
}

export async function DELETE(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const member = await staffMember(account, req.nextUrl.searchParams.get("id"));
  if (!member) return notFound("Staff member not found");
  const { error } = await supabaseAdmin.from("User").delete().eq("id", member.id);
  if (error) {
    const inUse = /foreign key|violates/i.test(error.message);
    return NextResponse.json(
      { error: inUse ? `${member.name} has records in the system, so they can't be removed. Revoke their access instead.` : error.message },
      { status: inUse ? 409 : 500 }
    );
  }
  return NextResponse.json({ ok: true });
}
