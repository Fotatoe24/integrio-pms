import { createClient } from "@supabase/supabase-js";
import { lazyClient, requireEnv } from "@/lib/lazy-supabase";
import { fetchIcal } from "@/lib/ical-url";
import { manilaInstant } from "@/lib/booking-rates";
import { readAll } from "@/lib/read-all";

// Created on first use, so importing this never needs the settings.
export const supabaseAdmin = lazyClient(() =>
  createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY)
  )
);

type ImportedStay = { id: string; externalUid: string; checkIn: string; checkOut: string; status: string; notes: string | null };

/** A text value from an iCal line: \n, \, \; and \\ escapes undone. */
function icalText(v: string) {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

/** YYYY-MM-DD from an iCal DATE or DATE-TIME value. */
function icalDay(v: string) {
  const d = v.replace(/T.*$/, "");
  return /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null;
}

/** The value of the first `NAME` or `NAME;params` line in an event. */
function prop(event: string, name: string) {
  return new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, "m").exec(event)?.[1]?.trim() ?? null;
}

// Waiting stays: the ones a calendar change may move or cancel. A guest who
// has checked in or out, or a booking someone cancelled here, is left alone.
const OPEN = ["PENDING", "CONFIRMED"];

export async function syncPropertyIcal(
  propertyId: string,
  airbnbIcalUrl: string
) {
  // Allowed calendar hosts and public addresses only (see lib/ical-url.ts).
  const raw = await fetchIcal(airbnbIcalUrl);
  // Long lines are folded onto the next line, which starts with a space or tab.
  const icsText = raw.replace(/\r?\n[ \t]/g, "");
  // A sign-in page or error page must not read as "an empty calendar", or
  // every imported stay would be cancelled below.
  if (!/BEGIN:VCALENDAR/i.test(icsText)) throw new Error("That link didn't return a calendar.");
  const events = icsText.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || [];

  // What this unit already imported, by calendar UID.
  const existing = new Map<string, ImportedStay>();
  for (const b of await readAll<ImportedStay>((a, z) =>
    supabaseAdmin
      .from("Booking")
      .select("id, externalUid, checkIn, checkOut, status, notes")
      .eq("propertyId", propertyId)
      .not("externalUid", "is", null)
      .order("id")
      .range(a, z)
  )) {
    if (!existing.has(b.externalUid)) existing.set(b.externalUid, b);
  }

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  const seen = new Set<string>();

  for (const event of events) {
    const uid = prop(event, "UID");
    const start = icalDay(prop(event, "DTSTART") ?? "");
    const end = icalDay(prop(event, "DTEND") ?? "");
    const summary = icalText(prop(event, "SUMMARY") ?? "") || "Airbnb Guest";
    if (!uid || !start || !end) continue;
    seen.add(uid);

    // Airbnb sends dates only. Hold the unit from the usual 2 PM check-in to
    // the 11 AM checkout, Manila time.
    const checkIn = manilaInstant(start, "2:00 PM");
    const checkOut = manilaInstant(end, "11:00 AM");
    if (!checkIn || !checkOut || checkOut <= checkIn) continue;

    const had = existing.get(uid);
    if (had) {
      // The guest changed their dates on the calendar site.
      const moved = Date.parse(had.checkIn) !== Date.parse(checkIn) || Date.parse(had.checkOut) !== Date.parse(checkOut);
      if (moved && OPEN.includes(had.status)) {
        const { error } = await supabaseAdmin.from("Booking").update({ checkIn, checkOut }).eq("id", had.id);
        if (!error) {
          updated++;
          continue;
        }
      }
      skipped++;
      continue;
    }

    const lower = summary.toLowerCase();
    const isBlock = lower.includes("not available") || lower.includes("blocked");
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

  // Stays that dropped off the calendar were cancelled there. Only ones that
  // haven't started: calendars may leave out stays already under way or over.
  const now = Date.now();
  let cancelled = 0;
  for (const b of existing.values()) {
    if (seen.has(b.externalUid) || !OPEN.includes(b.status) || Date.parse(b.checkIn) <= now) continue;
    const note = "Cancelled on the calendar site (no longer in its calendar).";
    const { error } = await supabaseAdmin
      .from("Booking")
      .update({ status: "CANCELLED", notes: b.notes ? `${b.notes}\n${note}` : note })
      .eq("id", b.id);
    if (!error) cancelled++;
  }

  return { imported, updated, cancelled, skipped, total: events.length };
}

/** A sync error as a plain sentence, without the "Error: " prefix. */
export function syncErrorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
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
