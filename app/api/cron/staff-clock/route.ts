// Every 15 minutes (cron-job.org, with CRON_SECRET), for accounts with Staffing on:
//  - closes punches people forgot to clock out of, at the owner's auto
//    clock-out time or 4 hours after the shift (16 hours at most), flagged
//    auto_closed for review on the timesheet;
//  - tells the owner about published shifts nobody clocked into 15 minutes in.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { secretsMatch } from "@/lib/bot-auth";
import { readAll } from "@/lib/read-all";
import { ACCOUNT_FEATURES } from "@/lib/account-features";
import { autoCloseAt, breakMinutes, noShows } from "@/lib/staffing/clock";
import { ENTRY_COLUMNS, notify, type EntryRow } from "@/lib/staffing/clock-server";
import { manilaClock } from "@/lib/staffing/schedule-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) {
    console.error("CRON_SECRET is missing or shorter than 16 characters; refusing the cron call.");
    return NextResponse.json({ error: "Cron isn't configured." }, { status: 503 });
  }
  if (!secretsMatch(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const now = Date.now();
    const { data: owners, error: ownersError } = await supabaseAdmin.from("User").select("id").eq(ACCOUNT_FEATURES.staffing.column, true);
    if (ownersError) throw ownersError;
    const ownerIds = (owners ?? []).map((o) => o.id as string);
    if (!ownerIds.length) return NextResponse.json({ accounts: 0, closed: 0, noShows: 0 });

    // ── Forgotten clock-outs ──
    const open = await readAll<EntryRow & { owner_id: string }>((a, b) =>
      supabaseAdmin
        .from("TimeEntry")
        .select(`${ENTRY_COLUMNS}, owner_id`)
        .in("owner_id", ownerIds)
        .eq("status", "OPEN")
        .order("clock_in")
        .order("id")
        .range(a, b)
        .returns<(EntryRow & { owner_id: string })[]>()
    );
    const shiftIds = [...new Set(open.map((e) => e.shiftId).filter((x): x is string => !!x))];
    const [shiftRows, settingsRows] = await Promise.all([
      shiftIds.length ? supabaseAdmin.from("Shift").select("id, ends_at").in("id", shiftIds) : Promise.resolve({ data: [], error: null }),
      supabaseAdmin.from("StaffSettings").select("owner_id, auto_clockout_time").in("owner_id", ownerIds),
    ]);
    if (shiftRows.error) throw shiftRows.error;
    if (settingsRows.error) throw settingsRows.error;
    const shiftEnd = new Map((shiftRows.data ?? []).map((s) => [s.id as string, s.ends_at as string]));
    const autoTime = new Map((settingsRows.data ?? []).map((s) => [s.owner_id as string, (s.auto_clockout_time as string | null) ?? null]));

    let closed = 0;
    for (const e of open) {
      const at = autoCloseAt(e.clock_in, e.shiftId ? shiftEnd.get(e.shiftId) ?? null : null, autoTime.get(e.owner_id) ?? null);
      if (now < at) continue;
      const { data: breaks, error: brError } = await supabaseAdmin
        .from("BreakEntry")
        .select("id, started_at, ended_at, paid")
        .eq("owner_id", e.owner_id)
        .eq("timeEntryId", e.id);
      if (brError) throw brError;
      // A break still running ends when the punch is closed (or when it started, if later).
      for (const b of (breaks ?? []).filter((x) => !x.ended_at)) {
        const end = Math.max(at, Date.parse(b.started_at as string));
        await supabaseAdmin.from("BreakEntry").update({ ended_at: iso(end) }).eq("id", b.id);
        b.ended_at = iso(end);
      }
      const mins = breakMinutes(
        (breaks ?? []).map((b) => ({ startedAt: b.started_at as string, endedAt: b.ended_at as string | null, paid: b.paid as boolean })),
        at
      );
      const { data: done, error } = await supabaseAdmin
        .from("TimeEntry")
        .update({ clock_out: iso(at), break_minutes: mins, auto_closed: true, status: "SUBMITTED" })
        .eq("id", e.id)
        .eq("status", "OPEN")
        .select("id");
      if (error) throw error;
      if (!done?.length) continue; // clocked out meanwhile
      closed++;
      await notify(e.owner_id, e.employeeId, "AUTO_CLOCKOUT", { entryId: e.id, clockIn: e.clock_in, clockOut: iso(at), at: manilaClock(iso(at)) });
    }

    // ── No-shows ──
    const shifts = await readAll<{ id: string; owner_id: string; employeeId: string; starts_at: string; ends_at: string; shift_date: string }>((a, b) =>
      supabaseAdmin
        .from("Shift")
        .select('id, owner_id, "employeeId", starts_at, ends_at, shift_date')
        .in("owner_id", ownerIds)
        .eq("status", "PUBLISHED")
        .not("employeeId", "is", null)
        .gte("starts_at", iso(now - 12 * HOUR))
        .lte("starts_at", iso(now - 15 * 60_000))
        .order("starts_at")
        .order("id")
        .range(a, b)
    );
    let alerted = 0;
    if (shifts.length) {
      const people = [...new Set(shifts.map((s) => s.employeeId))];
      const [entries, sent, names] = await Promise.all([
        readAll<{ employeeId: string; shiftId: string | null; clock_in: string }>((a, b) =>
          supabaseAdmin
            .from("TimeEntry")
            .select('"employeeId", "shiftId", clock_in')
            .in("owner_id", ownerIds)
            .in("employeeId", people)
            .gte("clock_in", iso(now - 15 * HOUR))
            .order("clock_in")
            .order("id")
            .range(a, b)
        ),
        readAll<{ payload: { shiftId?: string } }>((a, b) =>
          supabaseAdmin
            .from("StaffNotification")
            .select("payload")
            .in("owner_id", ownerIds)
            .eq("kind", "NO_SHOW")
            .gte("createdAt", iso(now - 2 * 24 * HOUR))
            .order("createdAt")
            .order("id")
            .range(a, b)
        ),
        supabaseAdmin.from("Employee").select("id, name").in("id", people),
      ]);
      if (names.error) throw names.error;
      const told = new Set(sent.map((n) => n.payload?.shiftId));
      const nameOf = new Map((names.data ?? []).map((p) => [p.id as string, p.name as string]));
      const missing = noShows(
        shifts.map((s) => ({ ...s, startsAt: s.starts_at, endsAt: s.ends_at })),
        entries.map((e) => ({ employeeId: e.employeeId, shiftId: e.shiftId, clockIn: e.clock_in })),
        now
      ).filter((s) => !told.has(s.id));
      for (const s of missing) {
        await notify(s.owner_id, null, "NO_SHOW", { shiftId: s.id, employeeId: s.employeeId, name: nameOf.get(s.employeeId) ?? null, date: s.shift_date, start: manilaClock(s.starts_at) });
        alerted++;
      }
    }
    return NextResponse.json({ accounts: ownerIds.length, closed, noShows: alerted });
  } catch (error) {
    const message = error instanceof Error ? error.message : (error as { message?: string })?.message ?? "Unknown error";
    console.error("staff-clock cron failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
