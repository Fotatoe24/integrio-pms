// app/api/housekeeping/schedule/route.ts
// Returns checkouts (today/tomorrow/week) and check-ins (today/tomorrow)
// with guest info, payment status, balance, and per-unit ready/dirty flag.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, notSignedIn } from "@/lib/server-session";
import { manilaDateString, addDaysManila } from "@/lib/manila-time";
import { manilaDate } from "@/lib/booking-rates";

// Start of a Manila calendar day as an instant. Bookings are stored in UTC,
// where a 7 AM Manila checkout is still the day before.
const dayStart = (date: string) => `${date}T00:00:00+08:00`;

export async function GET(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const ownerId = account.ownerId;
  const asked = Number(req.nextUrl.searchParams.get("days") || "1"); // 1 = today+tomorrow, 7 = week
  const rangeDays = Number.isFinite(asked) ? Math.min(Math.max(Math.round(asked), 0), 31) : 1;

  const today = manilaDateString();
  const rangeEnd = addDaysManila(today, rangeDays);

  const { data: properties } = await supabaseAdmin
    .from("Property")
    .select("id, name")
    .eq("owner_id", ownerId);

  const propertyIds = (properties || []).map((p) => p.id);

  const { data: bookings, error } = await supabaseAdmin
    .from("Booking")
    .select("*, Payment(*)")
    .in("propertyId", propertyIds)
    .neq("status", "CANCELLED")
    .gte("checkOut", dayStart(today))
    .lt("checkOut", dayStart(addDaysManila(rangeEnd, 1)));

  if (error)
    return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: checkins } = await supabaseAdmin
    .from("Booking")
    .select("*, Payment(*)")
    .in("propertyId", propertyIds)
    .neq("status", "CANCELLED")
    .gte("checkIn", dayStart(today))
    .lt("checkIn", dayStart(addDaysManila(today, 2)));

  const { data: cleaningStatuses } = await supabaseAdmin
    .from("UnitCleaningStatus")
    .select("*")
    .in("propertyId", propertyIds);

  type PaidRow = { status: string; amount: number | string | null };
  function balanceFor(b: { totalFee?: number | string | null; Payment?: PaidRow[] | null }) {
    const paid = (b.Payment || [])
      .filter((p) => p.status === "PAID" || p.status === "COMPLETED")
      .reduce((sum: number, p) => sum + Number(p.amount || 0), 0);
    return Number(b.totalFee || 0) - paid;
  }

  function readyFor(propertyId: string, latestCheckoutISO: string | null) {
    const status = (cleaningStatuses || []).find(
      (c) => c.propertyId === propertyId
    );
    if (!latestCheckoutISO) return true;
    if (!status?.last_cleaned_at) return false;
    return new Date(status.last_cleaned_at) >= new Date(latestCheckoutISO);
  }

  const tomorrow = addDaysManila(today, 1);
  const checkoutList = (bookings || []).map((b) => {
    const date = manilaDate(b.checkOut);
    return { ...b, date, isToday: date === today, isTomorrow: date === tomorrow };
  });

  // The last checkout on this unit at or before a check-in: the clean that
  // matters for that guest. Also looks before today (a guest who left
  // yesterday), from every booking on the unit.
  const { data: recentOut } = await supabaseAdmin
    .from("Booking")
    .select("propertyId, checkOut")
    .in("propertyId", propertyIds)
    .neq("status", "CANCELLED")
    .gte("checkOut", dayStart(addDaysManila(today, -30)))
    .lt("checkOut", dayStart(addDaysManila(today, 2)));
  function lastCheckoutBefore(propertyId: string, checkIn: string): string | null {
    let best: string | null = null;
    for (const c of recentOut || []) {
      if (c.propertyId !== propertyId || !c.checkOut) continue;
      if (Date.parse(c.checkOut) > Date.parse(checkIn)) continue;
      if (!best || Date.parse(c.checkOut) > Date.parse(best)) best = c.checkOut;
    }
    return best;
  }

  const checkinList = (checkins || []).map((b) => {
    const balance = balanceFor(b);
    const ready = readyFor(b.propertyId, lastCheckoutBefore(b.propertyId, b.checkIn));
    const date = manilaDate(b.checkIn);
    return {
      id: b.id,
      propertyId: b.propertyId,
      guestName: b.guestName,
      contactNo: b.contactNo,
      checkIn: b.checkIn,
      date,
      isToday: date === today,
      isTomorrow: date === tomorrow,
      totalFee: b.totalFee,
      balance,
      paymentStatus:
        balance <= 0
          ? "PAID"
          : balance < Number(b.totalFee || 0)
          ? "PARTIAL"
          : "UNPAID",
      unitReady: ready,
      unitNotReadyFlag: !ready, // owner-visible flag
    };
  });

  return NextResponse.json({
    properties,
    checkouts: checkoutList,
    checkins: checkinList,
    cleaningStatuses,
  });
}
