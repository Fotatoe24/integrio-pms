// Server-only helpers for the schedule routes (/api/staff/schedule and
// /api/staff/my-schedule): who is asking and what they may do, and the
// shape a shift is sent in.
import type { NextRequest } from "next/server";
import { isOwnerRole } from "@/lib/roles";
import { requireFeature, type Account } from "@/lib/server-session";
import { employeeForUser, ensureStaffing, staffError, type EmployeeRow } from "./server";

export const SHIFT_COLUMNS =
  'id, "employeeId", shift_date, starts_at, ends_at, break_minutes, position, "propertyId", notes, status, accepted_at, published_at, pay_override';

export interface ShiftRow {
  id: string;
  employeeId: string | null;
  shift_date: string;
  starts_at: string;
  ends_at: string;
  break_minutes: number;
  position: string | null;
  propertyId: string | null;
  notes: string | null;
  status: string;
  accepted_at: string | null;
  published_at: string | null;
  pay_override?: unknown;
}

/** "HH:MM" Manila time of an ISO timestamp. */
export const manilaClock = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(11, 16);

/** A shift as the schedule pages get it (never the pay override: that's pay). */
export function shiftJson(s: ShiftRow) {
  return {
    id: s.id,
    employeeId: s.employeeId ? String(s.employeeId) : null,
    date: s.shift_date,
    start: manilaClock(s.starts_at),
    end: manilaClock(s.ends_at),
    startsAt: new Date(s.starts_at).toISOString(),
    endsAt: new Date(s.ends_at).toISOString(),
    breakMinutes: s.break_minutes ?? 0,
    position: s.position,
    propertyId: s.propertyId,
    notes: s.notes,
    status: s.status,
    acceptedAt: s.accepted_at,
    publishedAt: s.published_at,
  };
}

export interface ScheduleContext {
  account: Account;
  /** The caller's own Employee row in this account, if they have one. */
  me: EmployeeRow | null;
  owner: boolean;
  /** Owners, and staff with "build the schedule" ticked. */
  canManage: boolean;
}

/** The caller with Staffing on and set up, or a ready-to-return error. */
export async function scheduleContext(req: NextRequest): Promise<{ ctx: ScheduleContext; error?: never } | { ctx?: never; error: Response }> {
  const a = await requireFeature(req, "staffing");
  if (a.error) return { error: a.error };
  const { account } = a;
  const setup = await ensureStaffing(account.ownerId);
  if (setup.error) return { error: staffError(setup.error) };
  const { employee, error } = await employeeForUser(account.ownerId, account.userId);
  if (error) return { error: staffError(error) };
  const owner = isOwnerRole(account.role);
  return { ctx: { account, me: employee, owner, canManage: owner || !!employee?.can_schedule } };
}
