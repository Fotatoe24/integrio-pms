// Expense notes for the caller's account (housekeeping, auditor, owners).
//   GET                                   the account's notes, newest first
//   POST   { content, category, amount }
//   PATCH  { id, content, category, amount }
//   DELETE ?id=<note id>
// Owners can edit or delete any note in their account; everyone else only
// the notes they wrote.
import { NextRequest, NextResponse } from "next/server";
import { isOwnerRole } from "@/lib/roles";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn, type Account } from "@/lib/server-session";

export const dynamic = "force-dynamic";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

function readNote(b: Record<string, unknown>) {
  const content = typeof b.content === "string" ? b.content.trim().slice(0, 2000) : "";
  const category = typeof b.category === "string" && /^[a-z_ -]{1,40}$/i.test(b.category) ? b.category.toLowerCase() : "general";
  const amount = b.amount === "" || b.amount == null ? 0 : Number(b.amount);
  if (!content) return "Write what the expense was for.";
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) return "Amount should be zero or more.";
  return { content, category, amount };
}

async function noteFor(account: Account, id: unknown) {
  if (typeof id !== "string" || !id) return null;
  const { data } = await supabaseAdmin
    .from("ExpenseNote")
    .select("id, owner_id, created_by")
    .eq("id", id)
    .eq("owner_id", account.ownerId)
    .maybeSingle();
  if (!data) return null;
  return isOwnerRole(account.role) || data.created_by === account.userId ? data : "forbidden";
}

export async function GET(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const { data, error } = await supabaseAdmin
    .from("ExpenseNote")
    .select("*")
    .eq("owner_id", account.ownerId)
    .order("createdAt", { ascending: false });
  if (error) return bad(error.message, 500);
  return NextResponse.json({ notes: data ?? [] });
}

export async function POST(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const note = readNote(await req.json().catch(() => ({})));
  if (typeof note === "string") return bad(note);
  const { data, error } = await supabaseAdmin
    .from("ExpenseNote")
    .insert({ ...note, owner_id: account.ownerId, created_by: account.userId })
    .select()
    .single();
  if (error) return bad(error.message, 500);
  return NextResponse.json({ note: data });
}

export async function PATCH(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const body = await req.json().catch(() => ({}));
  const current = await noteFor(account, body.id);
  if (!current) return notFound("Note not found");
  if (current === "forbidden") return bad("You can only edit notes you wrote.", 403);
  const note = readNote(body);
  if (typeof note === "string") return bad(note);
  const { data, error } = await supabaseAdmin
    .from("ExpenseNote")
    .update({ ...note, updatedAt: new Date().toISOString() })
    .eq("id", current.id)
    .select()
    .single();
  if (error) return bad(error.message, 500);
  return NextResponse.json({ note: data });
}

export async function DELETE(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const current = await noteFor(account, req.nextUrl.searchParams.get("id"));
  if (!current) return notFound("Note not found");
  if (current === "forbidden") return bad("You can only delete notes you wrote.", 403);
  const { error } = await supabaseAdmin.from("ExpenseNote").delete().eq("id", current.id);
  if (error) return bad(error.message, 500);
  return NextResponse.json({ ok: true });
}
