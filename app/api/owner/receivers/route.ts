// People who receive payments, for the caller's account.
//   POST { name }     DELETE ?id=<receiver id>
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn } from "@/lib/server-session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const { name } = await req.json().catch(() => ({}));
  const clean = typeof name === "string" ? name.trim().slice(0, 120) : "";
  if (!clean) return NextResponse.json({ error: "Enter a name." }, { status: 400 });
  const { data, error } = await supabaseAdmin
    .from("Receiver")
    .insert({ owner_id: account.ownerId, name: clean })
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ receiver: data });
}

export async function DELETE(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return notFound("Receiver not found");
  const { data, error } = await supabaseAdmin
    .from("Receiver")
    .delete()
    .eq("id", id)
    .eq("owner_id", account.ownerId)
    .select("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return notFound("Receiver not found");
  return NextResponse.json({ ok: true });
}
