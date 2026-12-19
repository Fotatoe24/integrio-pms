// Everything the owner dashboard shows, for the caller's account.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notSignedIn } from "@/lib/server-session";
import { accountBookingsAndPayments, accountExpenseNotes } from "@/lib/account-snapshot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const account = await getAccount(req); // /api/owner is owner-only in ROUTE_ROLES
  if (!account) return notSignedIn();
  try {
    const [core, expenseNotes, staff, receivers] = await Promise.all([
      accountBookingsAndPayments(account.ownerId),
      accountExpenseNotes(account.ownerId),
      supabaseAdmin
        .from("User")
        .select("id, name, email, role, status, createdAt, invited_at")
        .eq("owner_id", account.ownerId)
        .neq("id", account.ownerId)
        .order("createdAt", { ascending: false }),
      supabaseAdmin.from("Receiver").select("*").eq("owner_id", account.ownerId).order("createdAt", { ascending: true }),
    ]);
    if (staff.error) throw staff.error;
    return NextResponse.json({
      ...core,
      // Only these fields, whatever the select returns: never hashes or tokens.
      employees: (staff.data ?? []).map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        status: u.status,
        createdAt: u.createdAt,
        invited_at: u.invited_at ?? null,
      })),
      expenseNotes,
      receivers: receivers.data ?? [],
    });
  } catch (err) {
    const message = (err as { message?: string })?.message ?? "Could not load your dashboard";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
