// The web time clock (Staffing add-on).
//   GET   the caller's clock (open punch, break, shift, this week's punches);
//         owners and timesheet approvers also get who's on the clock now.
//   POST  { punch: "in" | "out" | "break_start" | "break_end", lat?, lng? }
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { badRequest } from "@/lib/addon-server";
import { clientIp, readFences, workedHours } from "@/lib/staffing/clock";
import { PUNCHES, clockState, loadClockSettings, recordPunch, whoIsIn, type Punch } from "@/lib/staffing/clock-server";
import { scheduleContext } from "@/lib/staffing/schedule-server";
import { staffError } from "@/lib/staffing/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  const { account, me, owner } = c.ctx;
  const ownerId = account.ownerId;
  const canSeeTeam = owner || !!me?.can_approve_timesheets;

  const [settings, properties] = await Promise.all([
    loadClockSettings(ownerId),
    supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
  ]);
  if (settings.error) return staffError(settings.error);
  if (properties.error) return staffError(properties.error);

  const body: Record<string, unknown> = {
    employee: me ? { id: me.id, name: me.name } : null,
    canSeeTeam,
    needsLocation: readFences(settings.data.geofence).length > 0,
    networkOnly: (settings.data.ip_allowlist ?? []).length > 0,
    properties: properties.data ?? [],
    clock: me ? await clockState(ownerId, me.id) : null,
  };

  if (canSeeTeam) {
    const [inNow, people] = await Promise.all([
      whoIsIn(ownerId),
      supabaseAdmin.from("Employee").select("id, name, color").eq("owner_id", ownerId),
    ]);
    if (inNow.error) return staffError(inNow.error);
    if (people.error) return staffError(people.error);
    const names = new Map((people.data ?? []).map((p) => [p.id as string, p]));
    const now = Date.now();
    body.team = inNow.list
      .map(({ employeeId, entry, onBreak }) => ({
        employeeId,
        name: (names.get(employeeId)?.name as string | undefined) ?? "Someone",
        color: (names.get(employeeId)?.color as string | null | undefined) ?? null,
        since: entry.clock_in,
        onBreak,
        late: entry.is_late,
        source: entry.source,
        hours: workedHours(entry.clock_in, null, entry.break_minutes, now),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  const { account, me } = c.ctx;
  if (!me) return NextResponse.json({ error: "You aren't on this account's staff list, so there's nothing to clock." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!(PUNCHES as readonly string[]).includes(b.punch as string)) return badRequest("Unknown punch.");
  const lat = Number(b.lat);
  const lng = Number(b.lng);
  const location = b.lat != null && b.lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  return recordPunch({ ownerId: account.ownerId, employee: me, punch: b.punch as Punch, source: "WEB", ip: clientIp(req.headers), location });
}
