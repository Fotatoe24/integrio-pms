// Units, bookings, payments and expense notes for the auditor dashboard.
import { NextRequest, NextResponse } from "next/server";
import { getAccount, notSignedIn } from "@/lib/server-session";
import { accountBookingsAndPayments, accountExpenseNotes } from "@/lib/account-snapshot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const account = await getAccount(req); // ROUTE_ROLES: auditor and owners
  if (!account) return notSignedIn();
  try {
    const [core, expenseNotes] = await Promise.all([
      accountBookingsAndPayments(account.ownerId),
      accountExpenseNotes(account.ownerId),
    ]);
    return NextResponse.json({ ...core, expenseNotes });
  } catch (err) {
    const message = (err as { message?: string })?.message ?? "Could not load the audit data";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
