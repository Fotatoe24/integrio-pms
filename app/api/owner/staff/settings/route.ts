// Staffing setup for owners: account settings, each person's pay and
// permissions, pay rules, holidays and leave types.
//   GET              → everything, after first-use setup (ensureStaffing)
//   PATCH { kind }   → (rule fields use ruleKind) settings | employee | employee_add | rule | rule_delete |
//                      holiday | holiday_delete | holidays_seed | leave_type
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabase-server";
import { requireFeature } from "@/lib/server-session";
import { OWNER_ROLES } from "@/lib/roles";
import { badRequest, isDate, isTime, text } from "@/lib/addon-server";
import { manilaDateString } from "@/lib/manila-time";
import { readRule } from "@/lib/staffing/pay";
import {
  LEAVE_VISIBILITY,
  PAY_PERIODS,
  PAY_TYPES,
  employeeForOwner,
  ensureStaffing,
  loadEmployees,
  ruleFromRow,
  seedHolidays,
  staffError,
  type EmployeeRow,
} from "@/lib/staffing/server";

export const dynamic = "force-dynamic";

const notFound = (what: string) => NextResponse.json({ error: `${what} not found` }, { status: 404 });

export async function GET(req: NextRequest) {
  const a = await requireFeature(req, "staffing", OWNER_ROLES);
  if (a.error) return a.error;
  const { ownerId } = a.account;

  const setup = await ensureStaffing(ownerId);
  if (setup.error) return staffError(setup.error);

  const year = Number(manilaDateString().slice(0, 4));
  const [settings, employees, logins, rules, holidays, leaveTypes, properties, kiosks] = await Promise.all([
    supabaseAdmin.from("StaffSettings").select("*").eq("owner_id", ownerId).single(),
    loadEmployees(ownerId),
    supabaseAdmin.from("User").select("id, email, status").eq("owner_id", ownerId),
    supabaseAdmin.from("PayRule").select("*").eq("owner_id", ownerId).order("kind").order("priority"),
    supabaseAdmin
      .from("Holiday")
      .select("id, date, name, type")
      .eq("owner_id", ownerId)
      .gte("date", `${year - 1}-01-01`)
      .lte("date", `${year + 1}-12-31`)
      .order("date"),
    supabaseAdmin.from("LeaveType").select("id, name, paid, counts_against_allowance, color, is_active").eq("owner_id", ownerId).order("name"),
    supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
    supabaseAdmin.from("KioskDevice").select('id, name, last_seen_at, "createdAt"').eq("owner_id", ownerId).is("revoked_at", null).order("createdAt"),
  ]);
  for (const r of [settings, employees, rules, holidays, leaveTypes]) if (r.error) return staffError(r.error);
  const loginOf = new Map((logins.data ?? []).map((u) => [String(u.id), u]));

  return NextResponse.json({
    settings: settings.data,
    employees: ((employees.data ?? []) as EmployeeRow[]).map((e) => employeeForOwner(e, e.userId ? loginOf.get(String(e.userId)) : undefined)),
    rules: (rules.data ?? []).map(ruleFromRow),
    holidays: holidays.data ?? [],
    leaveTypes: (leaveTypes.data ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      paid: t.paid,
      countsAgainstAllowance: t.counts_against_allowance,
      color: t.color,
      isActive: t.is_active,
    })),
    properties: properties.data ?? [],
    // Older databases may not have the kiosk table yet: show none rather than fail.
    kiosks: (kiosks.data ?? []).map((k) => ({ id: k.id, name: k.name, lastSeenAt: k.last_seen_at, createdAt: k.createdAt })),
    warnings: setup.warnings,
  });
}

const num = (v: unknown, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

/** Settings fields the owner may change, checked and mapped to columns. */
function readSettings(b: Record<string, unknown>): Record<string, unknown> | string {
  const out: Record<string, unknown> = {};
  for (const [key, col] of [
    ["requireShiftAcceptance", "require_shift_acceptance"],
    ["allowSelfTimesheets", "allow_self_timesheets"],
    ["allowAutoSwaps", "allow_auto_swaps"],
    ["kioskPhoto", "kiosk_photo"],
  ] as const) {
    if (b[key] !== undefined) {
      if (typeof b[key] !== "boolean") return `${key} must be true or false.`;
      out[col] = b[key];
    }
  }
  const numbers = [
    ["lateGraceMinutes", "late_grace_minutes", 0, 240, "Late grace must be 0 to 240 minutes."],
    ["otDailyHours", "ot_daily_hours", 1, 24, "Overtime starts after 1 to 24 hours."],
    ["dailyHourCap", "daily_hour_cap", 1, 24, "Daily cap must be 1 to 24 hours."],
    ["weeklyHourCap", "weekly_hour_cap", 1, 168, "Weekly cap must be 1 to 168 hours."],
    ["minRestHours", "min_rest_hours", 0, 24, "Rest between shifts must be 0 to 24 hours."],
    ["monthlyDivisorDays", "monthly_divisor_days", 200, 366, "Working days a year must be 200 to 366."],
  ] as const;
  for (const [key, col, min, max, message] of numbers) {
    if (b[key] === undefined) continue;
    const n = num(b[key], min, max);
    if (n === null) return message;
    out[col] = col === "late_grace_minutes" || col === "monthly_divisor_days" ? Math.round(n) : n;
  }
  if (b.autoClockoutTime !== undefined) {
    if (b.autoClockoutTime === null || b.autoClockoutTime === "") out.auto_clockout_time = null;
    else if (isTime(b.autoClockoutTime)) out.auto_clockout_time = b.autoClockoutTime;
    else return "Auto clock-out time must be HH:MM.";
  }
  if (b.leaveVisibility !== undefined) {
    if (!(LEAVE_VISIBILITY as readonly string[]).includes(b.leaveVisibility as string)) return "Unknown leave visibility.";
    out.leave_visibility = b.leaveVisibility;
  }
  if (b.payPeriod !== undefined) {
    if (!(PAY_PERIODS as readonly string[]).includes(b.payPeriod as string)) return "Unknown pay period.";
    out.pay_period = b.payPeriod;
  }
  if (b.ipAllowlist !== undefined) {
    if (!Array.isArray(b.ipAllowlist)) return "IP allow-list must be a list.";
    const ips = b.ipAllowlist.map((x) => String(x).trim()).filter(Boolean);
    if (ips.length > 20) return "At most 20 addresses.";
    if (ips.some((ip) => !/^[0-9a-f:.]+(\/\d{1,3})?$/i.test(ip))) return "Use IP addresses like 203.0.113.7 or 203.0.113.0/24.";
    out.ip_allowlist = [...new Set(ips)];
  }
  if (b.geofence !== undefined) {
    // [{ propertyId?, lat, lng, radiusM }] stored as [{ propertyId, lat, lng, radius_m }].
    if (b.geofence === null) out.geofence = null;
    else {
      if (!Array.isArray(b.geofence)) return "Allowed areas must be a list.";
      if (b.geofence.length > 20) return "At most 20 allowed areas.";
      const fences = [];
      for (const f of b.geofence as Record<string, unknown>[]) {
        const lat = num(f?.lat, -90, 90);
        const lng = num(f?.lng, -180, 180);
        const radius = num(f?.radiusM, 25, 5000);
        if (lat === null || lng === null) return "Each allowed area needs a latitude (-90 to 90) and longitude (-180 to 180).";
        if (radius === null) return "An allowed area's radius must be 25 to 5000 metres.";
        fences.push({ propertyId: f.propertyId ? String(f.propertyId) : null, lat, lng, radius_m: Math.round(radius) });
      }
      out.geofence = fences.length ? fences : null;
    }
  }
  if (!Object.keys(out).length) return "Nothing to change.";
  return out;
}

export async function PATCH(req: NextRequest) {
  const a = await requireFeature(req, "staffing", OWNER_ROLES);
  if (a.error) return a.error;
  const { ownerId } = a.account;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  if (b.kind === "settings") {
    const fields = readSettings(b);
    if (typeof fields === "string") return badRequest(fields);
    const fenceUnits = [...new Set(((fields.geofence as { propertyId: string | null }[] | null) ?? []).map((f) => f.propertyId).filter((x): x is string => !!x))];
    if (fenceUnits.length) {
      const { data: units, error: unitError } = await supabaseAdmin.from("Property").select("id").eq("owner_id", ownerId).in("id", fenceUnits);
      if (unitError) return staffError(unitError);
      if ((units ?? []).length !== fenceUnits.length) return badRequest("An allowed area names a unit that isn't yours.");
    }
    const { error } = await supabaseAdmin.from("StaffSettings").update(fields).eq("owner_id", ownerId);
    return error ? staffError(error) : NextResponse.json({ ok: true });
  }

  if (b.kind === "kiosk_revoke") {
    const { data, error } = await supabaseAdmin
      .from("KioskDevice")
      .update({ revoked_at: new Date().toISOString() })
      .eq("owner_id", ownerId)
      .eq("id", String(b.id ?? ""))
      .is("revoked_at", null)
      .select("id");
    if (error) return staffError(error);
    if (!data?.length) return NextResponse.json({ error: "Kiosk not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  if (b.kind === "employee") {
    if (typeof b.id !== "string" || !b.id) return badRequest("Missing employee.");
    const out: Record<string, unknown> = {};
    if (b.payType !== undefined) {
      if (!(PAY_TYPES as readonly string[]).includes(b.payType as string)) return badRequest("Pay type must be hourly, daily or monthly.");
      out.pay_type = b.payType;
    }
    if (b.baseRate !== undefined) {
      const n = num(b.baseRate, 0, 10_000_000);
      if (n === null) return badRequest("Rate must be ₱0 or more.");
      out.base_rate = Math.round(n * 100) / 100;
    }
    if (b.restDays !== undefined) {
      if (!Array.isArray(b.restDays)) return badRequest("Rest days must be a list of weekdays.");
      const days = [...new Set(b.restDays.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (days.length !== b.restDays.length) return badRequest("Rest days must be weekdays 0 to 6.");
      out.rest_days = days;
    }
    for (const [key, col] of [
      ["canSchedule", "can_schedule"],
      ["canApproveTimesheets", "can_approve_timesheets"],
      ["canApproveLeave", "can_approve_leave"],
      ["isActive", "is_active"],
    ] as const) {
      if (b[key] === undefined) continue;
      if (typeof b[key] !== "boolean") return badRequest(`${key} must be true or false.`);
      out[col] = b[key];
    }
    if (b.color !== undefined) out.color = text(b.color, 20);
    if (b.name !== undefined) {
      const name = text(b.name, 100);
      if (!name) return badRequest("Name can't be empty.");
      out.name = name;
    }
    if (b.pin !== undefined) {
      if (b.pin === null || b.pin === "") out.kiosk_pin_hash = null;
      else if (typeof b.pin === "string" && /^\d{4,6}$/.test(b.pin)) out.kiosk_pin_hash = await bcrypt.hash(b.pin, 10);
      else return badRequest("PIN must be 4 to 6 digits.");
    }
    if (!Object.keys(out).length) return badRequest("Nothing to change.");
    const { data, error } = await supabaseAdmin.from("Employee").update(out).eq("id", b.id).eq("owner_id", ownerId).select("id");
    if (error) return staffError(error);
    if (!data?.length) return notFound("Employee");
    return NextResponse.json({ ok: true });
  }

  if (b.kind === "employee_add") {
    // Someone on the schedule who never signs in (e.g. a part-time cleaner).
    const name = text(b.name, 100);
    if (!name) return badRequest("Give their name.");
    const { error } = await supabaseAdmin.from("Employee").insert({ id: randomUUID(), name, owner_id: ownerId });
    return error ? staffError(error) : NextResponse.json({ ok: true }, { status: 201 });
  }

  if (b.kind === "rule") {
    // `kind` names the change here; the rule's own kind comes as ruleKind.
    const rule = readRule({ ...b, kind: b.ruleKind });
    if (typeof rule === "string") return badRequest(rule);
    const propIds = rule.config.propertyIds;
    if (propIds?.length) {
      const { data } = await supabaseAdmin.from("Property").select("id").eq("owner_id", ownerId).in("id", propIds);
      if ((data ?? []).length !== propIds.length) return badRequest("That unit isn't in this account.");
    }
    const row = {
      name: rule.name,
      kind: rule.kind,
      config: rule.config,
      mode: rule.mode,
      value: rule.value,
      priority: rule.priority,
      is_active: rule.isActive !== false,
    };
    if (typeof b.id === "string" && b.id) {
      const { data, error } = await supabaseAdmin.from("PayRule").update(row).eq("id", b.id).eq("owner_id", ownerId).select("id");
      if (error) return staffError(error);
      return data?.length ? NextResponse.json({ ok: true }) : notFound("Rule");
    }
    const { error } = await supabaseAdmin.from("PayRule").insert({ ...row, owner_id: ownerId });
    return error ? staffError(error) : NextResponse.json({ ok: true }, { status: 201 });
  }

  if (b.kind === "rule_delete") {
    const { data, error } = await supabaseAdmin.from("PayRule").delete().eq("id", b.id as string).eq("owner_id", ownerId).select("id");
    if (error) return staffError(error);
    return data?.length ? NextResponse.json({ ok: true }) : notFound("Rule");
  }

  if (b.kind === "holiday") {
    if (!isDate(b.date)) return badRequest("Pick a date.");
    const name = text(b.name, 100);
    if (!name) return badRequest("Name the holiday.");
    if (b.type !== "REGULAR" && b.type !== "SPECIAL") return badRequest("Holiday is regular or special.");
    const { error } = await supabaseAdmin
      .from("Holiday")
      .upsert({ owner_id: ownerId, date: b.date, name, type: b.type }, { onConflict: "owner_id,date" });
    return error ? staffError(error) : NextResponse.json({ ok: true });
  }

  if (b.kind === "holiday_delete") {
    const { data, error } = await supabaseAdmin.from("Holiday").delete().eq("id", b.id as string).eq("owner_id", ownerId).select("id");
    if (error) return staffError(error);
    return data?.length ? NextResponse.json({ ok: true }) : notFound("Holiday");
  }

  if (b.kind === "holidays_seed") {
    const year = num(b.year, 2000, 2100);
    if (year === null || !Number.isInteger(year)) return badRequest("Pick a year.");
    const { error, added } = await seedHolidays(ownerId, year, false);
    return error ? staffError(error) : NextResponse.json({ ok: true, added });
  }

  if (b.kind === "leave_type") {
    const name = text(b.name, 60);
    if (!name) return badRequest("Name the leave type.");
    const row = {
      name,
      paid: b.paid !== false,
      counts_against_allowance: b.countsAgainstAllowance !== false,
      is_active: b.isActive !== false,
      color: text(b.color, 20),
    };
    const q =
      typeof b.id === "string" && b.id
        ? supabaseAdmin.from("LeaveType").update(row).eq("id", b.id).eq("owner_id", ownerId).select("id")
        : supabaseAdmin.from("LeaveType").insert({ ...row, owner_id: ownerId }).select("id");
    const { data, error } = await q;
    if (error?.code === "23505") return NextResponse.json({ error: `There's already a leave type called ${name}.` }, { status: 409 });
    if (error) return staffError(error);
    return data?.length ? NextResponse.json({ ok: true }) : notFound("Leave type");
  }

  return badRequest("Unknown change.");
}
