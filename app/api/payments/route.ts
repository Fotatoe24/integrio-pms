// Payment records for the caller's account (Financials page, owners only).
//   POST   { bookingId, type, amount, status, paidAt?, notes? }
//   PATCH  { id, bookingId, type, amount, status, paidAt?, notes? }
//   PATCH  { id, markPaid: true }
//   DELETE ?id=<payment id>
// Every payment must hang off a booking on one of the account's units.
import { NextRequest, NextResponse } from "next/server";
import { canAccess } from "@/lib/roles";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn, type Account } from "@/lib/server-session";
import { bookingInAccount, paymentInAccount } from "@/lib/booking-access";

export const dynamic = "force-dynamic";

const TYPES = ["DOWNPAYMENT", "BALANCE", "FULL", "ADDITIONAL", "REFUND"];
const STATUSES = ["PENDING", "PAID", "OVERDUE", "REFUNDED", "CANCELLED"];

async function authorize(req: NextRequest): Promise<Account | NextResponse> {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  if (!canAccess(account.role, "/dashboard/financials")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return account;
}

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

function readPayment(b: Record<string, unknown>) {
  const amount = typeof b.amount === "number" ? b.amount : parseFloat(String(b.amount ?? ""));
  const type = String(b.type ?? "");
  const status = String(b.status ?? "PENDING");
  if (!TYPES.includes(type)) return "Choose a payment type.";
  if (!STATUSES.includes(status)) return "Unknown payment status.";
  if (!Number.isFinite(amount) || amount <= 0) return "Amount should be more than zero.";
  let paidAt: string | null = null;
  if (typeof b.paidAt === "string" && b.paidAt) {
    const d = new Date(b.paidAt);
    if (Number.isNaN(d.getTime())) return "Invalid paid date.";
    paidAt = d.toISOString();
  }
  const notes = typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 1000) : null;
  return { type, status, amount, paidAt, notes };
}

export async function POST(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;
  const body = await req.json().catch(() => ({}));
  const booking = await bookingInAccount(account.ownerId, body.bookingId);
  if (!booking) return notFound("Booking not found");
  const p = readPayment(body);
  if (typeof p === "string") return bad(p);
  const { data, error } = await supabaseAdmin.from("Payment").insert({ ...p, bookingId: booking.id }).select().single();
  if (error) return bad(error.message, 500);
  return NextResponse.json({ payment: data });
}

export async function PATCH(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;
  const body = await req.json().catch(() => ({}));
  const current = await paymentInAccount(account.ownerId, body.id);
  if (!current) return notFound("Payment not found");

  if (body.markPaid === true) {
    const { error } = await supabaseAdmin
      .from("Payment")
      .update({ status: "PAID", paidAt: new Date().toISOString() })
      .eq("id", current.id);
    if (error) return bad(error.message, 500);
    return NextResponse.json({ ok: true });
  }

  const booking = await bookingInAccount(account.ownerId, body.bookingId ?? current.bookingId);
  if (!booking) return notFound("Booking not found");
  const p = readPayment(body);
  if (typeof p === "string") return bad(p);
  const { data, error } = await supabaseAdmin
    .from("Payment")
    .update({ ...p, bookingId: booking.id })
    .eq("id", current.id)
    .select()
    .single();
  if (error) return bad(error.message, 500);
  return NextResponse.json({ payment: data });
}

export async function DELETE(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;
  const current = await paymentInAccount(account.ownerId, req.nextUrl.searchParams.get("id"));
  if (!current) return notFound("Payment not found");
  const { error } = await supabaseAdmin.from("Payment").delete().eq("id", current.id);
  if (error) return bad(error.message, 500);
  return NextResponse.json({ ok: true });
}
