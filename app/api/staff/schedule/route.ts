// The team schedule (Staffing add-on).
//   GET    ?from=YYYY-MM-DD&days=7   shifts in range; managers also get drafts,
//                                    templates, warnings and (owners) cost
//   POST   { action: "create" | "copy_week" | "publish" | "template_save" | "template_delete", … }
//   PATCH  { id, …fields }           edit a shift (managers)
//   DELETE ?id=                      drafts are deleted; published shifts are cancelled
// Managers are owners and staff with "build the schedule" ticked. Everyone
// else sees the published schedule, read-only, without pay.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { badRequest, forbidden, isDate, isTime, text } from "@/lib/addon-server";
import { manilaDateString } from "@/lib/manila-time";
import { computePay, type PayRule } from "@/lib/staffing/pay";
import { parseShift, shiftTimestamps } from "@/lib/staffing/parseShift";
import { addDays, scheduleWarnings, weekStart, hoursByEmployee } from "@/lib/staffing/schedule";
import { loadEmployees, ruleFromRow, staffError, type EmployeeRow } from "@/lib/staffing/server";
import { SHIFT_COLUMNS, scheduleContext, shiftJson, type ScheduleContext, type ShiftRow } from "@/lib/staffing/schedule-server";

export const dynamic = "force-dynamic";

const MAX_DAYS = 42;
const notFound = (what: string) => NextResponse.json({ error: `${what} not found` }, { status: 404 });
const int = (v: unknown, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

async function settingsFor(ownerId: string) {
  return supabaseAdmin
    .from("StaffSettings")
    .select("daily_hour_cap, weekly_hour_cap, min_rest_hours, ot_daily_hours, monthly_divisor_days, require_shift_acceptance")
    .eq("owner_id", ownerId)
    .single();
}

function shiftsBetween(ownerId: string, from: string, to: string) {
  return supabaseAdmin
    .from("Shift")
    .select(SHIFT_COLUMNS)
    .eq("owner_id", ownerId)
    .gte("shift_date", from)
    .lte("shift_date", to)
    .order("starts_at");
}

export async function GET(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  const { account, canManage, owner } = c.ctx;
  const ownerId = account.ownerId;

  const sp = req.nextUrl.searchParams;
  const fromRaw = sp.get("from");
  const from = isDate(fromRaw) ? fromRaw : weekStart(manilaDateString());
  // Up to six weeks at a time; a longer ask gets the first six.
  const asked = Number(sp.get("days"));
  const days = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_DAYS) : 7;
  const to = addDays(from, days - 1);

  // A day either side, so rest between shifts is checked across the edges.
  const [shifts, employees, settings, properties, templates] = await Promise.all([
    shiftsBetween(ownerId, addDays(from, -1), addDays(to, 1)),
    loadEmployees(ownerId),
    settingsFor(ownerId),
    supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
    canManage
      ? supabaseAdmin
          .from("ShiftTemplate")
          .select('id, name, start_time, end_time, break_minutes, position, "propertyId", color')
          .eq("owner_id", ownerId)
          .order("name")
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [shifts, employees, settings, templates]) if (r.error) return staffError(r.error);

  const people = ((employees.data ?? []) as EmployeeRow[]).filter((e) => e.is_active);
  const all = ((shifts.data ?? []) as ShiftRow[]).map(shiftJson).filter((s) => canManage || s.status === "PUBLISHED");
  const inRange = all.filter((s) => s.date >= from && s.date <= to);
  const s = settings.data!;

  const base = {
    from,
    to,
    canManage,
    requireAcceptance: s.require_shift_acceptance,
    myEmployeeId: c.ctx.me ? String(c.ctx.me.id) : null,
    employees: people.map((e) => ({ id: String(e.id), name: e.name ?? "Unnamed", color: e.color, ...(canManage ? { restDays: e.rest_days ?? [] } : {}) })),
    properties: properties.data ?? [],
    shifts: inRange,
    hours: hoursByEmployee(inRange),
  };
  if (!canManage) return NextResponse.json(base);

  const limits = { dailyHourCap: Number(s.daily_hour_cap), weeklyHourCap: Number(s.weekly_hour_cap), minRestHours: Number(s.min_rest_hours) };
  const restDays = Object.fromEntries(people.map((e) => [String(e.id), e.rest_days ?? []]));
  const warnings = Object.fromEntries(
    [...scheduleWarnings(all.filter((x) => x.employeeId), limits, restDays)].filter(([id]) => inRange.some((x) => x.id === id))
  );

  const result = {
    ...base,
    limits,
    warnings,
    templates: (templates.data ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      start: String(t.start_time).slice(0, 5),
      end: String(t.end_time).slice(0, 5),
      breakMinutes: t.break_minutes,
      position: t.position,
      propertyId: t.propertyId,
      color: t.color,
    })),
  };
  // Estimated pay: owners only (staff schedulers never see rates).
  if (!owner) return NextResponse.json(result);
  return NextResponse.json({ ...result, cost: await estimateCost(ownerId, people, inRange, from, to, s) });
}

async function estimateCost(
  ownerId: string,
  people: EmployeeRow[],
  shifts: ReturnType<typeof shiftJson>[],
  from: string,
  to: string,
  s: { ot_daily_hours: number; monthly_divisor_days: number }
) {
  const [rules, holidays] = await Promise.all([
    supabaseAdmin.from("PayRule").select("*").eq("owner_id", ownerId),
    supabaseAdmin.from("Holiday").select("date, name, type").eq("owner_id", ownerId).gte("date", from).lte("date", to),
  ]);
  const payRules: PayRule[] = (rules.data ?? []).map(ruleFromRow);
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  const byEmployee: Record<string, number> = {};
  let total = 0;
  for (const e of people) {
    const mine = shifts.filter((x) => x.employeeId === String(e.id) && x.status !== "CANCELLED");
    if (!mine.length) continue;
    const pay = computePay({
      employee: { id: String(e.id), payType: e.pay_type as "HOURLY" | "DAILY" | "MONTHLY", baseRate: Number(e.base_rate), restDays: e.rest_days ?? [] },
      entries: mine.map((x) => ({ id: x.id, start: x.startsAt, end: x.endsAt, breakMinutes: x.breakMinutes, propertyId: x.propertyId })),
      rules: payRules,
      holidays: (holidays.data ?? []) as { date: string; name: string; type: "REGULAR" | "SPECIAL" }[],
      settings: { otDailyHours: Number(s.ot_daily_hours), monthlyDivisorDays: Number(s.monthly_divisor_days) },
      // A monthly salary's share of these days.
      salaryShare: (days * 12) / 365,
    });
    byEmployee[String(e.id)] = pay.gross;
    total += pay.gross;
  }
  return { byEmployee, total: Math.round(total * 100) / 100 };
}

/* ── Writes (managers only) ─────────────────────────────────────────── */

interface ShiftFields {
  employeeId: string | null;
  date: string;
  start: string;
  end: string;
  breakMinutes: number;
  position: string | null;
  propertyId: string | null;
  notes: string | null;
}

/** Checks a shift from the request; `base` fills fields the request leaves out (edits). */
async function readShift(ctx: ScheduleContext, b: Record<string, unknown>, base?: ShiftFields): Promise<ShiftFields | NextResponse> {
  const ownerId = ctx.account.ownerId;
  let start = base?.start ?? "";
  let end = base?.end ?? "";
  if (typeof b.text === "string" && b.text.trim()) {
    const p = parseShift(b.text);
    if (!p.ok) return badRequest(p.error);
    start = p.start;
    end = p.end;
  } else {
    if (b.start !== undefined) start = String(b.start);
    if (b.end !== undefined) end = String(b.end);
  }
  if (!isTime(start) || !isTime(end)) return badRequest("Give the start and end times, like 09:00 and 17:00.");
  if (start === end) return badRequest("Start and end are the same time.");

  const date = b.date !== undefined ? b.date : base?.date;
  if (!isDate(date)) return badRequest("Pick a date.");

  const breakMinutes = b.breakMinutes !== undefined ? int(b.breakMinutes, 0, 480) : base?.breakMinutes ?? 0;
  if (breakMinutes === null) return badRequest("The break should be 0 to 480 minutes.");
  const { startsAt, endsAt } = shiftTimestamps(date, start, end);
  if ((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000 <= breakMinutes) return badRequest("The break is as long as the shift.");

  let employeeId = base?.employeeId ?? null;
  if (b.employeeId !== undefined) {
    employeeId = b.employeeId === null || b.employeeId === "" ? null : String(b.employeeId);
    if (employeeId) {
      const { data } = await supabaseAdmin.from("Employee").select("id, is_active").eq("owner_id", ownerId).eq("id", employeeId).maybeSingle();
      if (!data) return notFound("Person");
      if (!data.is_active) return badRequest("That person is inactive. Turn them back on in Staff setup first.");
    }
  }

  let propertyId = base?.propertyId ?? null;
  if (b.propertyId !== undefined) {
    propertyId = b.propertyId ? String(b.propertyId) : null;
    if (propertyId) {
      const { data } = await supabaseAdmin.from("Property").select("id").eq("owner_id", ownerId).eq("id", propertyId).maybeSingle();
      if (!data) return notFound("Unit");
    }
  }

  return {
    employeeId,
    date,
    start,
    end,
    breakMinutes,
    position: b.position !== undefined ? text(b.position, 60) : base?.position ?? null,
    propertyId,
    notes: b.notes !== undefined ? text(b.notes, 300) : base?.notes ?? null,
  };
}

function rowFor(ownerId: string, f: ShiftFields) {
  const { startsAt, endsAt } = shiftTimestamps(f.date, f.start, f.end);
  return {
    owner_id: ownerId,
    employeeId: f.employeeId,
    shift_date: f.date,
    starts_at: startsAt,
    ends_at: endsAt,
    break_minutes: f.breakMinutes,
    position: f.position,
    propertyId: f.propertyId,
    notes: f.notes,
  };
}

async function shiftInAccount(ownerId: string, id: unknown) {
  if (typeof id !== "string" || !id) return { shift: null, error: null };
  const { data, error } = await supabaseAdmin.from("Shift").select(SHIFT_COLUMNS).eq("owner_id", ownerId).eq("id", id).maybeSingle();
  return { shift: (data as ShiftRow | null) ?? null, error };
}

export async function POST(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  if (!c.ctx.canManage) return forbidden("Only the owner and people who build the schedule can change it.");
  const ownerId = c.ctx.account.ownerId;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  switch (b.action) {
    case "create": {
      let fields = b;
      // A template fills the times, break, position and unit.
      if (b.templateId) {
        const { data: t } = await supabaseAdmin.from("ShiftTemplate").select("*").eq("owner_id", ownerId).eq("id", String(b.templateId)).maybeSingle();
        if (!t) return notFound("Template");
        fields = {
          start: String(t.start_time).slice(0, 5),
          end: String(t.end_time).slice(0, 5),
          breakMinutes: t.break_minutes,
          position: t.position,
          propertyId: t.propertyId,
          ...b,
        };
      }
      const f = await readShift(c.ctx, fields);
      if (f instanceof NextResponse) return f;
      const { data, error } = await supabaseAdmin.from("Shift").insert({ ...rowFor(ownerId, f), status: "DRAFT" }).select(SHIFT_COLUMNS).single();
      if (error) return staffError(error);
      return NextResponse.json({ shift: shiftJson(data as ShiftRow) }, { status: 201 });
    }

    case "copy_week": {
      if (!isDate(b.from) || !isDate(b.to)) return badRequest("Pick the week to copy and the week to copy it to.");
      const src = weekStart(b.from);
      const dst = weekStart(b.to);
      if (src === dst) return badRequest("That's the same week.");
      const offset = (Date.parse(`${dst}T00:00:00Z`) - Date.parse(`${src}T00:00:00Z`)) / 86_400_000;
      const [source, target] = await Promise.all([shiftsBetween(ownerId, src, addDays(src, 6)), shiftsBetween(ownerId, dst, addDays(dst, 6))]);
      if (source.error) return staffError(source.error);
      if (target.error) return staffError(target.error);
      // Skip shifts the target week already has (same person, same start).
      const have = new Set(((target.data ?? []) as ShiftRow[]).filter((x) => x.status !== "CANCELLED").map((x) => `${x.employeeId}|${Date.parse(x.starts_at)}`));
      const shift = offset * 86_400_000;
      const rows = ((source.data ?? []) as ShiftRow[])
        .filter((x) => x.status !== "CANCELLED")
        .map((x) => ({
          owner_id: ownerId,
          employeeId: x.employeeId,
          shift_date: addDays(x.shift_date, offset),
          starts_at: new Date(Date.parse(x.starts_at) + shift).toISOString(),
          ends_at: new Date(Date.parse(x.ends_at) + shift).toISOString(),
          break_minutes: x.break_minutes,
          position: x.position,
          propertyId: x.propertyId,
          notes: x.notes,
          status: "DRAFT",
        }))
        .filter((x) => !have.has(`${x.employeeId}|${Date.parse(x.starts_at)}`));
      if (!rows.length) return NextResponse.json({ copied: 0 });
      const { error } = await supabaseAdmin.from("Shift").insert(rows);
      if (error) return staffError(error);
      return NextResponse.json({ copied: rows.length });
    }

    case "publish": {
      if (!isDate(b.from) || !isDate(b.to) || b.to < b.from) return badRequest("Pick the days to publish.");
      const { data, error } = await supabaseAdmin
        .from("Shift")
        .update({ status: "PUBLISHED", published_at: new Date().toISOString(), accepted_at: null })
        .eq("owner_id", ownerId)
        .eq("status", "DRAFT")
        .gte("shift_date", b.from)
        .lte("shift_date", b.to)
        .select("id");
      if (error) return staffError(error);
      return NextResponse.json({ published: (data ?? []).length });
    }

    case "template_save": {
      const name = text(b.name, 60);
      if (!name) return badRequest("Name the template, like Morning or Night.");
      const p = typeof b.text === "string" && b.text.trim() ? parseShift(b.text) : null;
      if (p && !p.ok) return badRequest(p.error);
      const start = p?.ok ? p.start : b.start;
      const end = p?.ok ? p.end : b.end;
      if (!isTime(start) || !isTime(end) || start === end) return badRequest("Give the template's start and end times, like 9-5.");
      const breakMinutes = int(b.breakMinutes ?? 0, 0, 480);
      if (breakMinutes === null) return badRequest("The break should be 0 to 480 minutes.");
      const propertyId = b.propertyId ? String(b.propertyId) : null;
      if (propertyId) {
        const { data } = await supabaseAdmin.from("Property").select("id").eq("owner_id", ownerId).eq("id", propertyId).maybeSingle();
        if (!data) return notFound("Unit");
      }
      const row = { owner_id: ownerId, name, start_time: start, end_time: end, break_minutes: breakMinutes, position: text(b.position, 60), propertyId, color: text(b.color, 20) };
      const q = b.id
        ? supabaseAdmin.from("ShiftTemplate").update(row).eq("owner_id", ownerId).eq("id", String(b.id)).select("id")
        : supabaseAdmin.from("ShiftTemplate").insert(row).select("id");
      const { data, error } = await q;
      if (error) return staffError(error);
      if (!data?.length) return notFound("Template");
      return NextResponse.json({ id: data[0].id });
    }

    case "template_delete": {
      const { data, error } = await supabaseAdmin.from("ShiftTemplate").delete().eq("owner_id", ownerId).eq("id", String(b.id ?? "")).select("id");
      if (error) return staffError(error);
      if (!data?.length) return notFound("Template");
      return NextResponse.json({ ok: true });
    }

    default:
      return badRequest("Unknown action.");
  }
}

export async function PATCH(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  if (!c.ctx.canManage) return forbidden("Only the owner and people who build the schedule can change it.");
  const ownerId = c.ctx.account.ownerId;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { shift, error: findError } = await shiftInAccount(ownerId, b.id);
  if (findError) return staffError(findError);
  if (!shift) return notFound("Shift");
  if (shift.status === "CANCELLED" && b.status !== "DRAFT") return badRequest("This shift was cancelled. Restore it first.");

  const current = shiftJson(shift);
  const f = await readShift(c.ctx, b, current);
  if (f instanceof NextResponse) return f;
  const row: Record<string, unknown> = rowFor(ownerId, f);
  delete row.owner_id;
  // A published shift that moves to another person or time must be accepted again.
  const changed = f.employeeId !== current.employeeId || f.date !== current.date || f.start !== current.start || f.end !== current.end;
  if (shift.status === "PUBLISHED" && changed) row.accepted_at = null;
  if (b.status === "DRAFT" && shift.status === "CANCELLED") row.status = "DRAFT";

  const { data, error } = await supabaseAdmin.from("Shift").update(row).eq("owner_id", ownerId).eq("id", shift.id).select(SHIFT_COLUMNS).single();
  if (error) return staffError(error);
  return NextResponse.json({ shift: shiftJson(data as ShiftRow) });
}

export async function DELETE(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  if (!c.ctx.canManage) return forbidden("Only the owner and people who build the schedule can change it.");
  const ownerId = c.ctx.account.ownerId;
  const { shift, error: findError } = await shiftInAccount(ownerId, req.nextUrl.searchParams.get("id"));
  if (findError) return staffError(findError);
  if (!shift) return notFound("Shift");

  // A draft was never seen by staff: delete it. A published one stays, cancelled,
  // so the person sees it was taken off their schedule.
  if (shift.status === "DRAFT") {
    const { error } = await supabaseAdmin.from("Shift").delete().eq("owner_id", ownerId).eq("id", shift.id);
    if (error) return staffError(error);
    return NextResponse.json({ deleted: true });
  }
  const { error } = await supabaseAdmin.from("Shift").update({ status: "CANCELLED", accepted_at: null }).eq("owner_id", ownerId).eq("id", shift.id);
  if (error) return staffError(error);
  return NextResponse.json({ cancelled: true });
}
