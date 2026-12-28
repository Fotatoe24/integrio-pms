// Create, edit, re-status and delete bookings for the caller's account.
//   POST   { booking: {...}, payments?: [...], nightCleaning?: boolean }
//   PATCH  { id, booking: {...}, payments?: [...], nightCleaning?: boolean }
//   PATCH  { id, status }                      (status change only)
//   DELETE ?id=<booking id>
//
// The account comes from the auth cookie. A booking can only point at a unit
// the account owns, and the clash check runs here, so the browser's own check
// is just an early warning.
import { NextRequest, NextResponse } from "next/server";
import { canAccess } from "@/lib/roles";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notFound, notSignedIn, ownsProperty, type Account } from "@/lib/server-session";
import { bookingInAccount } from "@/lib/booking-access";
import { bookingConflict, isActiveStay, type ConflictBooking } from "@/lib/booking-conflict";

export const dynamic = "force-dynamic";

const STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN", "CHECKED_OUT", "CANCELLED"];
const PAYMENT_TYPES = ["DOWNPAYMENT", "FULL", "ADDITIONAL"];

async function authorize(req: NextRequest): Promise<Account | NextResponse> {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  if (!canAccess(account.role, "/dashboard/bookings")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return account;
}

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const text = (v: unknown, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);
const isoOrNull = (v: unknown) => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

type BookingRow = {
  propertyId: string;
  guestName: string;
  guestEmail: string | null;
  contactNo: string | null;
  guestCount: number;
  bookedBy: string | null;
  platform: string | null;
  stayType: string | null;
  checkIn: string;
  checkOut: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  hoursStayed: number | null;
  totalFee: number;
  status: string;
  source: string;
  notes: string | null;
};

/** Only the columns a booking form may set, checked. */
function readBooking(b: Record<string, unknown>): BookingRow | string {
  const propertyId = text(b.propertyId, 100);
  const guestName = text(b.guestName, 120);
  const checkIn = isoOrNull(b.checkIn);
  const checkOut = isoOrNull(b.checkOut);
  const status = typeof b.status === "string" ? b.status : "CONFIRMED";
  const guestCount = num(b.guestCount ?? 1);
  const totalFee = num(b.totalFee ?? 0);
  const hours = b.hoursStayed == null || b.hoursStayed === "" ? null : num(b.hoursStayed);
  if (!propertyId) return "Choose a unit.";
  if (!guestName) return "Guest name is required.";
  if (!checkIn || !checkOut) return "Check-in and check-out dates are required.";
  if (new Date(checkOut) <= new Date(checkIn)) return "Check-out must be after check-in.";
  if (!STATUSES.includes(status)) return "Unknown booking status.";
  if (!Number.isFinite(guestCount) || guestCount < 1 || guestCount > 100) return "Guest count should be between 1 and 100.";
  if (!Number.isFinite(totalFee) || totalFee < 0) return "Total fee can't be negative.";
  if (hours !== null && (!Number.isFinite(hours) || hours < 0)) return "Hours stayed can't be negative.";
  return {
    propertyId,
    guestName,
    guestEmail: text(b.guestEmail, 254),
    contactNo: text(b.contactNo, 40),
    guestCount: Math.round(guestCount),
    bookedBy: text(b.bookedBy, 120),
    platform: text(b.platform, 60),
    stayType: text(b.stayType, 60),
    checkIn,
    checkOut,
    checkInTime: text(b.checkInTime, 20),
    checkOutTime: text(b.checkOutTime, 20),
    hoursStayed: hours,
    totalFee,
    status,
    source: text(b.source, 30) ?? "DIRECT",
    notes: text(b.notes, 2000),
  };
}

type PaymentIn = { type: string; amount: number; paidAt: string; method: string | null; receivedBy: string | null };

/**
 * The form's paid rows (one per type). A row sent with amount 0 means "no
 * payment of this type": on an edit, the one the form showed is removed.
 */
function readPayments(list: unknown): { keep: PaymentIn[]; cleared: string[] } | string {
  if (list == null) return { keep: [], cleared: [] };
  if (!Array.isArray(list) || list.length > 3) return "Invalid payments.";
  const out: PaymentIn[] = [];
  const cleared: string[] = [];
  for (const p of list as Record<string, unknown>[]) {
    if (!PAYMENT_TYPES.includes(String(p?.type))) return "Unknown payment type.";
    const amount = num(p?.amount);
    if (amount === 0) {
      cleared.push(String(p.type));
      continue;
    }
    if (!Number.isFinite(amount) || amount < 0) continue; // blank rows are skipped, as before
    out.push({
      type: String(p.type),
      amount,
      paidAt: isoOrNull(p.paidAt) ?? new Date().toISOString(),
      method: text(p.method, 40),
      receivedBy: text(p.receivedBy, 120),
    });
  }
  return { keep: out, cleared };
}

/** "" or the reason this stay can't be saved. */
async function clash(row: BookingRow, excludeId: string | null) {
  if (row.status === "CANCELLED") return "";
  const { data } = await supabaseAdmin
    .from("Booking")
    .select("id, propertyId, guestName, checkIn, checkOut, stayType, status")
    .eq("propertyId", row.propertyId)
    .lt("checkIn", row.checkOut)
    .gt("checkOut", row.checkIn);
  return bookingConflict({ ...row, excludeId }, (data ?? []) as ConflictBooking[]);
}

/** The paid payment of this type the booking form shows, if any. */
async function formPayment(bookingId: string, type: string) {
  const { data } = await supabaseAdmin
    .from("Payment")
    .select("id")
    .eq("bookingId", bookingId)
    .eq("type", type)
    .eq("status", "PAID")
    .order("createdAt", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data;
}

// The form only shows paid payments, so it only ever changes those: a
// pending or overdue one from Financials is never marked paid by an edit.
async function savePayments(bookingId: string, payments: { keep: PaymentIn[]; cleared: string[] }) {
  for (const type of payments.cleared) {
    const existing = await formPayment(bookingId, type);
    if (!existing) continue;
    const { error } = await supabaseAdmin.from("Payment").delete().eq("id", existing.id);
    if (error) return error.message;
  }
  for (const p of payments.keep) {
    const row = { bookingId, type: p.type, amount: p.amount, status: "PAID", paidAt: p.paidAt, method: p.method, receivedBy: p.receivedBy };
    const existing = await formPayment(bookingId, p.type);
    const { error } = existing
      ? await supabaseAdmin.from("Payment").update(row).eq("id", existing.id)
      : await supabaseAdmin.from("Payment").insert(row);
    if (error) return error.message;
  }
  return null;
}

const nightCleaningLabel = (guestName: string, date: string) => `Night cleaning — ${guestName} (${date.slice(0, 10)})`;

/** True when the account already has a night-cleaning expense under one of these labels. */
async function hasNightCleaning(account: Account, labels: string[]) {
  const { data } = await supabaseAdmin
    .from("ExpenseNote")
    .select("id")
    .eq("owner_id", account.ownerId)
    .eq("category", "cleaning")
    .in("content", [...new Set(labels)])
    .limit(1);
  return (data?.length ?? 0) > 0;
}

async function addNightCleaning(account: Account, guestName: string, date: string) {
  await supabaseAdmin.from("ExpenseNote").insert({
    owner_id: account.ownerId,
    created_by: account.userId,
    content: nightCleaningLabel(guestName, date),
    category: "cleaning",
    amount: 300,
  });
}

// The database refuses a clashing save itself (db/migrations/20261228_booking_clash_guard.sql),
// which catches two people saving the same slot at the same moment.
const isDbClash = (message: string) => /Booking conflict/i.test(message);

/** The answer for a failed save: 409 with a plain message for a clash, else 500. */
function saveFailed(message: string) {
  return isDbClash(message)
    ? bad("This unit was just booked for these dates by someone else. Refresh and try again.", 409)
    : bad(message, 500);
}

export async function POST(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;
  const body = await req.json().catch(() => ({}));

  const row = readBooking(body.booking ?? {});
  if (typeof row === "string") return bad(row);
  const payments = readPayments(body.payments);
  if (typeof payments === "string") return bad(payments);
  if (!(await ownsProperty(account.ownerId, row.propertyId))) return notFound("Unit not found");

  const conflict = await clash(row, null);
  if (conflict) return bad(conflict, 409);

  const { data, error } = await supabaseAdmin.from("Booking").insert(row).select("id").single();
  if (error || !data) return saveFailed(error?.message ?? "Could not create the booking");

  const payErr = await savePayments(data.id, { keep: payments.keep, cleared: [] });
  if (body.nightCleaning === true) await addNightCleaning(account, row.guestName, row.checkIn);
  if (payErr) return NextResponse.json({ id: data.id, warning: `Booking saved, but a payment didn't: ${payErr}` });
  return NextResponse.json({ id: data.id });
}

export async function PATCH(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;
  const body = await req.json().catch(() => ({}));

  const current = await bookingInAccount(account.ownerId, body.id);
  if (!current) return notFound("Booking not found");

  // Status only (check in, check out, cancel …).
  if (body.booking === undefined) {
    if (!STATUSES.includes(body.status)) return bad("Unknown booking status.");
    // Bringing back a cancelled or checked-out stay: the unit may have been
    // booked again since.
    if (!isActiveStay(current.status) && isActiveStay(body.status)) {
      const { data: full } = await supabaseAdmin
        .from("Booking")
        .select("propertyId, checkIn, checkOut, stayType")
        .eq("id", current.id)
        .single();
      if (full) {
        const conflict = await clash({ ...full, status: body.status } as BookingRow, current.id);
        if (conflict) return bad(conflict, 409);
      }
    }
    const { error } = await supabaseAdmin.from("Booking").update({ status: body.status }).eq("id", current.id);
    if (error) return saveFailed(error.message);
    return NextResponse.json({ ok: true });
  }

  const row = readBooking(body.booking);
  if (typeof row === "string") return bad(row);
  const payments = readPayments(body.payments);
  if (typeof payments === "string") return bad(payments);
  if (row.propertyId !== current.propertyId && !(await ownsProperty(account.ownerId, row.propertyId))) {
    return notFound("Unit not found");
  }

  const conflict = await clash(row, current.id);
  if (conflict) return bad(conflict, 409);

  const { data: before } = await supabaseAdmin
    .from("Booking")
    .select("guestName, checkIn")
    .eq("id", current.id)
    .maybeSingle();
  const { error } = await supabaseAdmin.from("Booking").update(row).eq("id", current.id);
  if (error) return saveFailed(error.message);

  const payErr = await savePayments(current.id, payments);
  // Ticking night cleaning again on an edit must not charge a second ₱300: the
  // expense isn't linked to the booking, so look for it under the booking's
  // label from before the edit and after it.
  let nightCleaning: "added" | "already" | undefined;
  if (body.nightCleaning === true) {
    const labels = [nightCleaningLabel(row.guestName, row.checkIn)];
    if (before) labels.push(nightCleaningLabel(before.guestName, before.checkIn));
    if (await hasNightCleaning(account, labels)) nightCleaning = "already";
    else {
      await addNightCleaning(account, row.guestName, row.checkIn);
      nightCleaning = "added";
    }
  }
  if (payErr) return NextResponse.json({ id: current.id, nightCleaning, warning: `Booking saved, but a payment didn't: ${payErr}` });
  return NextResponse.json({ id: current.id, nightCleaning });
}

export async function DELETE(req: NextRequest) {
  const account = await authorize(req);
  if (account instanceof NextResponse) return account;

  const current = await bookingInAccount(account.ownerId, req.nextUrl.searchParams.get("id"));
  if (!current) return notFound("Booking not found");

  const { error } = await supabaseAdmin.from("Booking").delete().eq("id", current.id);
  if (error) {
    const inUse = /foreign key|violates/i.test(error.message);
    return bad(inUse ? "This booking still has payments or charges attached, so it can't be deleted. Cancel it instead." : error.message, inUse ? 409 : 500);
  }
  return NextResponse.json({ ok: true });
}
