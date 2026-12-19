// Server-only helpers for the Staffing add-on: first-use setup for an
// account and the shapes its API routes return. Every query filters on
// owner_id; "Employee" ids are compared as text (see the migration).
import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabase-server";
import { dbError } from "@/lib/addon-server";
import { manilaDateString } from "@/lib/manila-time";
import { DEFAULT_PH_RULES, type PayRule } from "./pay";
import { phHolidays } from "./holidays";

export const STAFFING_MIGRATION = "db/migrations/20261223_staffing.sql";

type DbError = { code?: string; message?: string } | null;
export const staffError = (error: DbError) => dbError(error, STAFFING_MIGRATION);

export const PAY_TYPES = ["HOURLY", "DAILY", "MONTHLY"] as const;
export const LEAVE_VISIBILITY = ["OWN", "APPROVED", "ALL"] as const;
export const PAY_PERIODS = ["SEMI_MONTHLY", "WEEKLY", "MONTHLY"] as const;

export const DEFAULT_LEAVE_TYPES = [
  { name: "Vacation", paid: true, counts_against_allowance: true, color: "teal" },
  { name: "Sick", paid: true, counts_against_allowance: true, color: "amber" },
  { name: "Emergency", paid: true, counts_against_allowance: true, color: "danger" },
  { name: "Unpaid", paid: false, counts_against_allowance: false, color: "gray" },
];

export interface EmployeeRow {
  id: string;
  name: string | null;
  role: string | null;
  userId: string | null;
  owner_id: string;
  pay_type: string;
  base_rate: number;
  kiosk_pin_hash: string | null;
  can_schedule: boolean;
  can_approve_timesheets: boolean;
  can_approve_leave: boolean;
  color: string | null;
  is_active: boolean;
  rest_days: number[];
}

export interface SettingsRow {
  id: string;
  owner_id: string;
  require_shift_acceptance: boolean;
  allow_self_timesheets: boolean;
  allow_auto_swaps: boolean;
  auto_clockout_time: string | null;
  late_grace_minutes: number;
  geofence: unknown;
  ip_allowlist: string[];
  kiosk_photo: boolean;
  leave_visibility: string;
  pay_period: string;
  ot_daily_hours: number;
  daily_hour_cap: number;
  weekly_hour_cap: number;
  min_rest_hours: number;
  monthly_divisor_days: number;
}

const EMPLOYEE_COLUMNS =
  'id, name, role, "userId", owner_id, pay_type, base_rate, kiosk_pin_hash, can_schedule, can_approve_timesheets, can_approve_leave, color, is_active, rest_days';

/** An employee as the owner (or auditor) sees it: pay included, PIN reduced to a yes/no. */
export function employeeForOwner(e: EmployeeRow, login?: { email?: string | null; status?: string | null }) {
  return {
    id: String(e.id),
    name: e.name ?? "Unnamed",
    role: e.role,
    userId: e.userId ? String(e.userId) : null,
    email: login?.email ?? null,
    loginStatus: login?.status ?? null,
    payType: e.pay_type,
    baseRate: Number(e.base_rate),
    hasPin: !!e.kiosk_pin_hash,
    canSchedule: e.can_schedule,
    canApproveTimesheets: e.can_approve_timesheets,
    canApproveLeave: e.can_approve_leave,
    color: e.color,
    isActive: e.is_active,
    restDays: e.rest_days ?? [],
  };
}

/** An employee as other staff see it: no pay, no PIN, no permissions. */
export function employeeForStaff(e: EmployeeRow) {
  return { id: String(e.id), name: e.name ?? "Unnamed", color: e.color, isActive: e.is_active };
}

export function ruleFromRow(r: Record<string, unknown>): PayRule {
  return {
    id: String(r.id),
    name: String(r.name),
    kind: r.kind as PayRule["kind"],
    config: (r.config ?? {}) as PayRule["config"],
    mode: r.mode as PayRule["mode"],
    value: Number(r.value),
    priority: Number(r.priority ?? 0),
    isActive: r.is_active !== false,
  };
}

/** Logins of this account that belong on the schedule (staff, not the owner). */
async function staffLogins(ownerId: string) {
  return supabaseAdmin.from("User").select("id, name, role, email, status").eq("owner_id", ownerId);
}

/**
 * Makes sure the account has its settings row, leave types, pay rules,
 * this year's holidays and an Employee row for each staff login. Cheap when
 * everything already exists. Returns the first database error, if any.
 */
export async function ensureStaffing(ownerId: string): Promise<{ error: DbError; warnings: string[] }> {
  const warnings: string[] = [];

  const settings = await supabaseAdmin.from("StaffSettings").select("id").eq("owner_id", ownerId).maybeSingle();
  if (settings.error) return { error: settings.error, warnings };
  if (!settings.data) {
    const { error } = await supabaseAdmin.from("StaffSettings").insert({ owner_id: ownerId });
    if (error && error.code !== "23505") return { error, warnings };
  }

  const [types, rules] = await Promise.all([
    supabaseAdmin.from("LeaveType").select("id", { count: "exact", head: true }).eq("owner_id", ownerId),
    supabaseAdmin.from("PayRule").select("id", { count: "exact", head: true }).eq("owner_id", ownerId),
  ]);
  if (types.error) return { error: types.error, warnings };
  if (rules.error) return { error: rules.error, warnings };
  if (!types.count) {
    const { error } = await supabaseAdmin
      .from("LeaveType")
      .upsert(DEFAULT_LEAVE_TYPES.map((t) => ({ ...t, owner_id: ownerId })), { onConflict: "owner_id,name", ignoreDuplicates: true });
    if (error) return { error, warnings };
  }
  if (!rules.count) {
    const { error } = await supabaseAdmin.from("PayRule").insert(
      DEFAULT_PH_RULES.map((r) => ({
        owner_id: ownerId,
        name: r.name,
        kind: r.kind,
        config: r.config,
        mode: r.mode,
        value: r.value,
        priority: r.priority,
      }))
    );
    if (error) return { error, warnings };
  }

  const year = Number(manilaDateString().slice(0, 4));
  const { error: holidayError } = await seedHolidays(ownerId, year, true);
  if (holidayError) return { error: holidayError, warnings };

  // One Employee row per staff login.
  const [logins, employees] = await Promise.all([
    staffLogins(ownerId),
    supabaseAdmin.from("Employee").select('id, "userId", owner_id').eq("owner_id", ownerId),
  ]);
  if (logins.error) return { error: logins.error, warnings };
  if (employees.error) return { error: employees.error, warnings };
  const linked = new Set((employees.data ?? []).filter((e) => e.userId).map((e) => String(e.userId)));
  const missing = (logins.data ?? []).filter((u) => !linked.has(String(u.id)));
  if (missing.length) {
    // An Employee made elsewhere for this login (before owner_id existed): claim it.
    const { data: orphans } = await supabaseAdmin
      .from("Employee")
      .select('id, "userId"')
      .is("owner_id", null)
      .in("userId", missing.map((u) => u.id));
    for (const o of orphans ?? []) {
      await supabaseAdmin.from("Employee").update({ owner_id: ownerId }).eq("id", o.id).is("owner_id", null);
      linked.add(String(o.userId));
    }
    for (const u of missing.filter((m) => !linked.has(String(m.id)))) {
      const { error } = await supabaseAdmin
        .from("Employee")
        .insert({ id: randomUUID(), name: u.name, role: u.role, userId: u.id, owner_id: ownerId });
      if (error) warnings.push(`Couldn't add ${u.name ?? "a team member"} to the staff list: ${error.message}`);
    }
  }
  return { error: null, warnings };
}

/** Adds the year's Philippine holidays unless the year already has some (or force). */
export async function seedHolidays(ownerId: string, year: number, onlyIfEmpty: boolean) {
  if (onlyIfEmpty) {
    const { count, error } = await supabaseAdmin
      .from("Holiday")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .gte("date", `${year}-01-01`)
      .lte("date", `${year}-12-31`);
    if (error) return { error, added: 0 };
    if (count) return { error: null, added: 0 };
  }
  const rows = phHolidays(year).map((h) => ({ owner_id: ownerId, date: h.date, name: h.name, type: h.type }));
  const { error } = await supabaseAdmin.from("Holiday").upsert(rows, { onConflict: "owner_id,date", ignoreDuplicates: true });
  return { error, added: error ? 0 : rows.length };
}

export async function loadEmployees(ownerId: string) {
  return supabaseAdmin.from("Employee").select(EMPLOYEE_COLUMNS).eq("owner_id", ownerId).order("name");
}

/** The signed-in user's own Employee row in this account, if any. */
export async function employeeForUser(ownerId: string, userId: string) {
  const { data, error } = await supabaseAdmin
    .from("Employee")
    .select(EMPLOYEE_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("userId", userId)
    .maybeSingle();
  return { employee: (data as EmployeeRow | null) ?? null, error };
}
