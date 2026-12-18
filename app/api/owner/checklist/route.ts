// app/api/owner/checklist/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn } from "@/lib/server-session";

async function ownsChecklist(ownerId: string, id: string | null) {
  if (!id) return false;
  const { data } = await supabaseAdmin
    .from("Checklist")
    .select("owner_id")
    .eq("id", id)
    .maybeSingle();
  return data?.owner_id === ownerId;
}

export async function GET(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const ownerId = account.ownerId;
  const { data } = await supabaseAdmin
    .from("Checklist")
    .select("*, ChecklistItem(*)")
    .eq("owner_id", ownerId)
    .eq("is_active", true)
    .order("createdAt", { ascending: false });
  return NextResponse.json({ checklists: data || [] });
}

export async function POST(req: NextRequest) {
  // { title, items: string[] }
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const { title, items } = await req.json();
  const owner_id = account.ownerId;
  const { data: checklist, error } = await supabaseAdmin
    .from("Checklist")
    .insert({ owner_id, title })
    .select()
    .single();
  if (error)
    return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = items.map((label: string, i: number) => ({
    checklistId: checklist.id,
    label,
    sort_order: i,
  }));
  if (rows.length) await supabaseAdmin.from("ChecklistItem").insert(rows);

  return NextResponse.json(checklist);
}

export async function PUT(req: NextRequest) {
  // { id, title?, items?: string[] } items replaces the full item list
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const { id, title, items } = await req.json();
  if (!(await ownsChecklist(account.ownerId, id))) return notFound("Checklist not found");
  if (title)
    await supabaseAdmin
      .from("Checklist")
      .update({ title, updatedAt: new Date().toISOString() })
      .eq("id", id);
  if (items) {
    await supabaseAdmin.from("ChecklistItem").delete().eq("checklistId", id);
    const rows = items.map((label: string, i: number) => ({
      checklistId: id,
      label,
      sort_order: i,
    }));
    if (rows.length) await supabaseAdmin.from("ChecklistItem").insert(rows);
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const id = req.nextUrl.searchParams.get("id");
  if (!(await ownsChecklist(account.ownerId, id))) return notFound("Checklist not found");
  await supabaseAdmin
    .from("Checklist")
    .update({ is_active: false })
    .eq("id", id);
  return NextResponse.json({ ok: true });
}
