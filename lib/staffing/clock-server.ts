// Server side of the time clock, shared by the web clock (/api/staff/clock)
// and the kiosk (/api/kiosk). The server takes the time; a client time is
// never trusted.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { readAll } from "@/lib/read-all";
import {
  autoCloseAt,
  breakMinutes,
  checkFences,
  ipAllowed,
  minutesEarly,
  minutesLate,
  readFences,
  shiftForPunch,
  workedHours,
  EARLY_WINDOW_MIN,
} from "./clock";
import { weekStart, addDays } from "./schedule";
import { staffError, type EmployeeRow, type SettingsRow } from "./server";
import { manilaClock } from "./schedule-server";

export const PHOTO_BUCKET = "staff-photos";
export const CLOCK_MIGRATION = "db/migrations/20261229_staff_clock.sql";
export const PUNCHES = ["in", "out", "break_start", "break_end"] as const;
export type Punch = (typeof PUNCHES)[number];

export const ENTRY_COLUMNS = 'id, "employeeId", "shiftId", clock_in, clock_out, break_minutes, source, is_late, status, auto_closed, photo_url';

export interface EntryRow {
  id: string;
  employeeId: string;
  shiftId: string | null;
  clock_in: string;
  clock_out: string | null;
  break_minutes: number;
  source: string;
  is_late: boolean;
  status: string;
  auto_closed: boolean;
  photo_url: string | null;
}
interface BreakRow {
  id: string;
  timeEntryId: string;
  started_at: string;
  ended_at: string | null;
  paid: boolean;
}

const HOUR = 3_600_000;
const manilaDate = (ms: number) => new Date(ms + 8 * HOUR).toISOString().slice(0, 10);
const fail = (message: string, status = 400, extra: Record<string, unknown> = {}) => NextResponse.json({ error: message, ...extra }, { status });

export async function loadClockSettings(ownerId: string) {
  return supabaseAdmin
    .from("StaffSettings")
    .select("late_grace_minutes, auto_clockout_time, geofence, ip_allowlist, kiosk_photo")
    .eq("owner_id", ownerId)
    .single<Pick<SettingsRow, "late_grace_minutes" | "auto_clockout_time" | "geofence" | "ip_allowlist" | "kiosk_photo">>();
}

/** Queues an in-app notification (sending comes with notifications). Never fails the punch. */
export async function notify(ownerId: string, employeeId: string | null, kind: string, payload: Record<string, unknown>) {
  const { error } = await supabaseAdmin.from("StaffNotification").insert({ owner_id: ownerId, employeeId, kind, payload, channel: "IN_APP" });
  if (error) console.error(`Couldn't queue the ${kind} notification:`, error.message);
}

async function openEntry(ownerId: string, employeeId: string) {
  return supabaseAdmin
    .from("TimeEntry")
    .select(ENTRY_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("employeeId", employeeId)
    .eq("status", "OPEN")
    .maybeSingle<EntryRow>();
}

async function breaksFor(ownerId: string, entryId: string) {
  return supabaseAdmin
    .from("BreakEntry")
    .select('id, "timeEntryId", started_at, ended_at, paid')
    .eq("owner_id", ownerId)
    .eq("timeEntryId", entryId)
    .order("started_at")
    .returns<BreakRow[]>();
}

/** Published shifts of one person around `now` (yesterday to tomorrow). */
async function nearbyShifts(ownerId: string, employeeId: string, now: number) {
  const day = manilaDate(now);
  return supabaseAdmin
    .from("Shift")
    .select('id, starts_at, ends_at, "propertyId", position')
    .eq("owner_id", ownerId)
    .eq("employeeId", employeeId)
    .eq("status", "PUBLISHED")
    .gte("shift_date", addDays(day, -1))
    .lte("shift_date", addDays(day, 1))
    .order("starts_at");
}

export interface PunchInput {
  ownerId: string;
  employee: EmployeeRow;
  punch: Punch;
  source: "WEB" | "KIOSK";
  ip: string | null;
  location: { lat: number; lng: number } | null;
  /** A JPEG data URL from the kiosk camera. */
  photo?: string | null;
}

/** Records one punch. Returns the person's clock state, or an error response. */
export async function recordPunch(p: PunchInput): Promise<NextResponse> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const { ownerId, employee } = p;
  if (!employee.is_active) return fail("This person is no longer on the active staff list.", 403);

  const settings = await loadClockSettings(ownerId);
  if (settings.error) return staffError(settings.error);
  const s = settings.data;

  if (!ipAllowed(p.ip, s.ip_allowlist ?? [])) {
    return fail("You can only clock in on the workplace network. Connect to its Wi-Fi and try again.", 403, { reason: "network" });
  }

  const open = await openEntry(ownerId, employee.id);
  if (open.error) return staffError(open.error);
  const entry = open.data;

  if (p.punch === "in") {
    if (entry) return fail("You're already clocked in.", 409);
    const shifts = await nearbyShifts(ownerId, employee.id, now);
    if (shifts.error) return staffError(shifts.error);
    const list = (shifts.data ?? []).map((x) => ({ id: x.id as string, startsAt: x.starts_at as string, endsAt: x.ends_at as string, propertyId: (x.propertyId as string | null) ?? null }));
    // A shift already clocked into today isn't picked again.
    const { data: used, error: usedError } = await supabaseAdmin
      .from("TimeEntry")
      .select('"shiftId"')
      .eq("owner_id", ownerId)
      .eq("employeeId", employee.id)
      .in("shiftId", list.length ? list.map((x) => x.id) : ["00000000-0000-0000-0000-000000000000"]);
    if (usedError) return staffError(usedError);
    const shift = shiftForPunch(list, now, new Set((used ?? []).map((u) => u.shiftId as string)));

    if (p.source === "WEB") {
      const fence = checkFences(readFences(s.geofence), p.location, shift?.propertyId ?? null);
      if (!fence.ok) {
        if (fence.reason === "no_location") return fail("Allow location access to clock in. The owner only allows clock-ins at work.", 400, { reason: "location" });
        return fail(`You're about ${formatDistance(fence.nearest!.meters)} away from work. Clock in when you're there.`, 403, { reason: "too_far" });
      }
    }

    let photoPath: string | null = null;
    if (p.source === "KIOSK" && s.kiosk_photo) {
      if (!p.photo) return fail("Look at the camera: this kiosk takes a photo at each punch.", 400, { reason: "photo" });
      const up = await uploadPhoto(ownerId, employee.id, p.photo, now);
      if ("error" in up) return up.error;
      photoPath = up.path;
    }

    const late = shift ? minutesLate(shift.startsAt, now, s.late_grace_minutes) : 0;
    const { data, error } = await supabaseAdmin
      .from("TimeEntry")
      .insert({
        owner_id: ownerId,
        employeeId: employee.id,
        shiftId: shift?.id ?? null,
        clock_in: nowIso,
        source: p.source,
        clock_in_lat: p.location?.lat ?? null,
        clock_in_lng: p.location?.lng ?? null,
        clock_in_ip: p.ip,
        photo_url: photoPath,
        is_late: late > 0,
        status: "OPEN",
      })
      .select(ENTRY_COLUMNS)
      .single<EntryRow>();
    // Two taps at once: the one-open-punch index stops the second.
    if (error?.code === "23505") return fail("You're already clocked in.", 409);
    if (error) return staffError(error);
    if (shift && late) await notify(ownerId, null, "LATE", { employeeId: employee.id, name: employee.name, shiftId: shift.id, minutes: late, entryId: data.id });
    const early = shift ? minutesEarly(shift.startsAt, now) : 0;
    if (shift && early) await notify(ownerId, null, "EARLY", { employeeId: employee.id, name: employee.name, shiftId: shift.id, minutes: early, entryId: data.id });
    return NextResponse.json({ ok: true, punch: "in", late, ...(await clockState(ownerId, employee.id, now)) });
  }

  if (!entry) return fail("You're not clocked in.", 409);
  const br = await breaksFor(ownerId, entry.id);
  if (br.error) return staffError(br.error);
  const breaks = br.data ?? [];
  const openBreak = breaks.find((b) => !b.ended_at) ?? null;

  if (p.punch === "break_start") {
    if (openBreak) return fail("You're already on a break.", 409);
    const { error } = await supabaseAdmin.from("BreakEntry").insert({ owner_id: ownerId, timeEntryId: entry.id, started_at: nowIso, paid: false });
    if (error) return staffError(error);
  } else if (p.punch === "break_end") {
    if (!openBreak) return fail("You're not on a break.", 409);
    const { error } = await supabaseAdmin.from("BreakEntry").update({ ended_at: nowIso }).eq("owner_id", ownerId).eq("id", openBreak.id);
    if (error) return staffError(error);
    const mins = breakMinutes(breaks.map((b) => ({ startedAt: b.started_at, endedAt: b.id === openBreak.id ? nowIso : b.ended_at, paid: b.paid })), now);
    const up = await supabaseAdmin.from("TimeEntry").update({ break_minutes: mins }).eq("owner_id", ownerId).eq("id", entry.id);
    if (up.error) return staffError(up.error);
  } else {
    let photoPath = entry.photo_url;
    if (p.source === "KIOSK" && s.kiosk_photo) {
      if (!p.photo) return fail("Look at the camera: this kiosk takes a photo at each punch.", 400, { reason: "photo" });
      const up = await uploadPhoto(ownerId, employee.id, p.photo, now);
      if ("error" in up) return up.error;
      // The clock-in photo stays the entry's photo; a clock-out one is kept only when there's none.
      photoPath = photoPath ?? up.path;
    }
    // Clocking out ends a break that's still running.
    if (openBreak) {
      const { error } = await supabaseAdmin.from("BreakEntry").update({ ended_at: nowIso }).eq("owner_id", ownerId).eq("id", openBreak.id);
      if (error) return staffError(error);
    }
    const mins = breakMinutes(breaks.map((b) => ({ startedAt: b.started_at, endedAt: b.ended_at ?? nowIso, paid: b.paid })), now);
    const out = Math.max(now, Date.parse(entry.clock_in) + 1000);
    const { error } = await supabaseAdmin
      .from("TimeEntry")
      .update({
        clock_out: new Date(out).toISOString(),
        clock_out_lat: p.location?.lat ?? null,
        clock_out_lng: p.location?.lng ?? null,
        break_minutes: mins,
        photo_url: photoPath,
        status: "SUBMITTED",
      })
      .eq("owner_id", ownerId)
      .eq("id", entry.id)
      .eq("status", "OPEN");
    if (error) return staffError(error);
  }
  return NextResponse.json({ ok: true, punch: p.punch, ...(await clockState(ownerId, employee.id, now)) });
}

function formatDistance(m: number) {
  return m >= 1000 ? `${Math.round(m / 100) / 10} km` : `${Math.round(m / 10) * 10} m`;
}

async function uploadPhoto(ownerId: string, employeeId: string, dataUrl: string, now: number): Promise<{ path: string } | { error: NextResponse }> {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return { error: fail("The photo didn't come through. Try again.", 400, { reason: "photo" }) };
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length > 400_000) return { error: fail("The photo is too large.", 400, { reason: "photo" }) };
  const path = `${ownerId}/${employeeId}/${now}.jpg`;
  const { error } = await supabaseAdmin.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) {
    console.error("Kiosk photo upload failed:", error.message);
    return { error: fail(`Couldn't save the photo. Make sure the ${PHOTO_BUCKET} storage bucket exists (run ${CLOCK_MIGRATION}).`, 503) };
  }
  return { path };
}

export function entryJson(e: EntryRow, now: number) {
  return {
    id: e.id,
    shiftId: e.shiftId,
    clockIn: e.clock_in,
    clockOut: e.clock_out,
    date: manilaDate(Date.parse(e.clock_in)),
    in: manilaClock(e.clock_in),
    out: e.clock_out ? manilaClock(e.clock_out) : null,
    breakMinutes: e.break_minutes,
    hours: workedHours(e.clock_in, e.clock_out, e.break_minutes, now),
    source: e.source,
    late: e.is_late,
    autoClosed: e.auto_closed,
    status: e.status,
  };
}

/** One person's clock: the open punch (with any break), the shift now or next, and this week's punches. */
export async function clockState(ownerId: string, employeeId: string, now = Date.now()) {
  const today = manilaDate(now);
  const monday = weekStart(today);
  const [open, week, shifts] = await Promise.all([
    openEntry(ownerId, employeeId),
    supabaseAdmin
      .from("TimeEntry")
      .select(ENTRY_COLUMNS)
      .eq("owner_id", ownerId)
      .eq("employeeId", employeeId)
      .gte("clock_in", new Date(Date.parse(`${monday}T00:00:00+08:00`)).toISOString())
      .order("clock_in", { ascending: false })
      .returns<EntryRow[]>(),
    nearbyShifts(ownerId, employeeId, now),
  ]);
  let onBreakSince: string | null = null;
  let breakSoFar = 0;
  if (open.data) {
    const br = await breaksFor(ownerId, open.data.id);
    const list = br.data ?? [];
    onBreakSince = list.find((b) => !b.ended_at)?.started_at ?? null;
    breakSoFar = breakMinutes(list.map((b) => ({ startedAt: b.started_at, endedAt: b.ended_at, paid: b.paid })), now);
  }
  const entries = (week.data ?? []).map((e) => entryJson(e, now));
  const upcoming = (shifts.data ?? [])
    .filter((x) => Date.parse(x.ends_at as string) > now)
    .map((x) => ({ id: x.id as string, startsAt: x.starts_at as string, endsAt: x.ends_at as string, start: manilaClock(x.starts_at as string), end: manilaClock(x.ends_at as string), date: manilaDate(Date.parse(x.starts_at as string)), position: (x.position as string | null) ?? null, propertyId: (x.propertyId as string | null) ?? null }));
  const current = upcoming.find((x) => Date.parse(x.startsAt) - EARLY_WINDOW_MIN * 60_000 <= now) ?? null;
  return {
    now: new Date(now).toISOString(),
    open: open.data ? { ...entryJson(open.data, now), onBreakSince, breakMinutes: breakSoFar, hours: workedHours(open.data.clock_in, null, breakSoFar, now) } : null,
    shift: current ?? upcoming[0] ?? null,
    entries,
    weekHours: Math.round(entries.reduce((a, e) => a + (e.id === open.data?.id ? workedHours(e.clockIn, null, breakSoFar, now) : e.hours), 0) * 100) / 100,
  };
}

/** Everyone on the clock now, for the owner's "who's in" view and the kiosk list. */
export async function whoIsIn(ownerId: string) {
  type Row = { employeeId: string; entry: EntryRow; onBreak: boolean };
  let open: EntryRow[];
  try {
    open = await readAll<EntryRow>((a, b) =>
      supabaseAdmin.from("TimeEntry").select(ENTRY_COLUMNS).eq("owner_id", ownerId).eq("status", "OPEN").order("clock_in").order("id").range(a, b).returns<EntryRow[]>()
    );
  } catch (error) {
    return { error: error as { message: string; code?: string }, list: [] as Row[] };
  }
  const ids = open.map((e) => e.id);
  const breaks = ids.length
    ? await supabaseAdmin.from("BreakEntry").select('"timeEntryId"').eq("owner_id", ownerId).in("timeEntryId", ids).is("ended_at", null)
    : { data: [], error: null };
  if (breaks.error) return { error: breaks.error, list: [] as Row[] };
  const onBreak = new Set((breaks.data ?? []).map((b) => b.timeEntryId as string));
  return { error: null, list: open.map((entry) => ({ employeeId: entry.employeeId, entry, onBreak: onBreak.has(entry.id) })) };
}

export { autoCloseAt };
