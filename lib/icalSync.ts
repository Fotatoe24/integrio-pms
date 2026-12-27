import { createClient } from "@supabase/supabase-js";
import { lazyClient, requireEnv } from "@/lib/lazy-supabase";
import { fetchIcal } from "@/lib/ical-url";
import { manilaInstant } from "@/lib/booking-rates";

// Created on first use, so importing this never needs the settings.
export const supabaseAdmin = lazyClient(() =>
  createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY)
  )
);

export async function syncPropertyIcal(
  propertyId: string,
  airbnbIcalUrl: string
) {
  // Allowed calendar hosts and public addresses only (see lib/ical-url.ts).
  const icsText = await fetchIcal(airbnbIcalUrl);
  const events = icsText.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || [];

  let imported = 0;
  let skipped = 0;

  for (const event of events) {
    const uid = event.match(/UID:(.*)/)?.[1]?.trim();
    const dtstart = event.match(/DTSTART[^:]*:(.*)/)?.[1]?.trim();
    const dtend = event.match(/DTEND[^:]*:(.*)/)?.[1]?.trim();
    const summary = event.match(/SUMMARY:(.*)/)?.[1]?.trim() || "Airbnb Guest";

    if (!uid || !dtstart || !dtend) continue;

    const isBlock =
      summary.toLowerCase().includes("not available") ||
      summary.toLowerCase().includes("blocked");

    // Per unit: two units can import the same calendar, and .single()
    // would miss a UID that is already there twice.
    const { data: existing } = await supabaseAdmin
      .from("Booking")
      .select("id")
      .eq("propertyId", propertyId)
      .eq("externalUid", uid)
      .limit(1)
      .maybeSingle();

    if (existing) {
      skipped++;
      continue;
    }

    const parseIcalDate = (d: string) => {
      const clean = d.replace(/T\d+Z?$/, "");
      return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
    };

    // Airbnb sends dates only. Hold the unit from the usual 2 PM check-in to
    // the 11 AM checkout, Manila time.
    const checkIn = manilaInstant(parseIcalDate(dtstart), "2:00 PM");
    const checkOut = manilaInstant(parseIcalDate(dtend), "11:00 AM");
    if (!checkIn || !checkOut || checkOut <= checkIn) continue;

    const { error } = await supabaseAdmin.from("Booking").insert({
      propertyId,
      guestName: isBlock ? "Blocked" : summary,
      checkIn,
      checkOut,
      status: isBlock ? "CANCELLED" : "CONFIRMED",
      source: "AIRBNB",
      externalUid: uid,
      guestCount: 1,
      notes: isBlock ? "Auto-blocked from Airbnb calendar" : null,
    });

    if (!error) imported++;
  }

  return { imported, skipped, total: events.length };
}

export async function updateSyncStatus(
  propertyId: string,
  status: "success" | "error",
  errorMsg?: string
) {
  await supabaseAdmin
    .from("Property")
    .update({
      lastSyncedAt: new Date().toISOString(),
      lastSyncStatus: status,
      lastSyncError: errorMsg ?? null,
    })
    .eq("id", propertyId);
}
