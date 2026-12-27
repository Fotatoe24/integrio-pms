import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isIcalEnabled } from "@/lib/server-session";
import { addDays, manilaDate } from "@/lib/booking-rates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  // Find property by token
  const { data: property, error: propError } = await supabaseAdmin
    .from("Property")
    .select("id, name, owner_id")
    .eq("ourIcalToken", token)
    .maybeSingle();

  // Unknown token, or the owner switched iCal off for their account.
  if (propError || !property || !(await isIcalEnabled(property.owner_id))) {
    // Return empty valid calendar instead of 404
    const empty = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Integrio PMS//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "END:VCALENDAR",
    ].join("\r\n");

    return new NextResponse(empty, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  }

  (async () => {
    try {
      await supabaseAdmin.from("IcalFetchLog").insert({
        propertyId: property.id,
        token,
        userAgent: req.headers.get("user-agent") ?? "unknown",
        ip: req.headers.get("x-forwarded-for") ?? "unknown",
        fetchedAt: new Date().toISOString(),
      });
    } catch {}
  })();

  // Get all non-cancelled bookings
  const { data: bookings } = await supabaseAdmin
    .from("Booking")
    .select("id, guestName, checkIn, checkOut, status")
    .eq("propertyId", property.id)
    .not("status", "eq", "CANCELLED");

  const now = new Date();
  const dtstamp = now.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";

  // All-day dates (Airbnb prefers these), by the Manila calendar: the server
  // runs in UTC, where a 7 AM checkout is still the day before.
  const ymd = (iso: string) => iso.replace(/-/g, "");

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Integrio PMS//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${String(property.name).replace(/[\r\n]+/g, " ")}`,
    "X-WR-TIMEZONE:Asia/Manila",
  ];

  for (const b of bookings || []) {
    if (!b.checkIn || !b.checkOut) continue;
    const startDay = manilaDate(b.checkIn);
    let endDay = manilaDate(b.checkOut);
    if (endDay < startDay) continue; // bad row
    // A Day stay starts and ends on the same date: block that whole day.
    if (endDay === startDay) endDay = addDays(startDay, 1);
    const start = ymd(startDay);
    const end = ymd(endDay);

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${b.id}@integrio-pms`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${start}`);
    lines.push(`DTEND;VALUE=DATE:${end}`);
    lines.push(`SUMMARY:Blocked`);
    lines.push(`STATUS:CONFIRMED`);
    lines.push("TRANSP:OPAQUE");
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  // Join with CRLF as required by RFC 5545
  const ics = lines.join("\r\n");

  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      // Header values must be plain ASCII: a unit name with "’" or an emoji
      // would otherwise make this route fail.
      "Content-Disposition": `attachment; filename="calendar.ics"; filename*=UTF-8''${encodeURIComponent(`${property.name}.ics`)}`,
      "Cache-Control": "no-cache, no-store, must-revalidate",
    },
  });
}
