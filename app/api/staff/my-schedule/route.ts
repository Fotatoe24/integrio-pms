// The signed-in person's own shifts (Staffing add-on).
//   GET                          published and cancelled shifts from a week ago to six weeks ahead
//   POST { action: "accept", id } accept a published shift (when the owner asks for acceptance)
// Drafts are never shown: they aren't on anyone's schedule until published.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { badRequest } from "@/lib/addon-server";
import { manilaDateString } from "@/lib/manila-time";
import { addDays, hoursByEmployee, weekStart } from "@/lib/staffing/schedule";
import { staffError } from "@/lib/staffing/server";
import { SHIFT_COLUMNS, scheduleContext, shiftJson, type ShiftRow } from "@/lib/staffing/schedule-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  const { account, me, canManage } = c.ctx;
  const ownerId = account.ownerId;
  const today = manilaDateString();

  const [settings, properties] = await Promise.all([
    supabaseAdmin.from("StaffSettings").select("require_shift_acceptance").eq("owner_id", ownerId).single(),
    supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
  ]);
  if (settings.error) return staffError(settings.error);
  const base = { today, canManage, requireAcceptance: settings.data.require_shift_acceptance, properties: properties.data ?? [] };
  if (!me) return NextResponse.json({ ...base, employee: null, shifts: [], weekHours: 0 });

  const { data, error } = await supabaseAdmin
    .from("Shift")
    .select(SHIFT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("employeeId", String(me.id))
    .in("status", ["PUBLISHED", "CANCELLED"])
    .gte("shift_date", addDays(today, -7))
    .lte("shift_date", addDays(today, 42))
    .order("starts_at");
  if (error) return staffError(error);
  const shifts = ((data ?? []) as ShiftRow[]).map(shiftJson);
  const monday = weekStart(today);
  const thisWeek = shifts.filter((s) => s.date >= monday && s.date <= addDays(monday, 6));
  return NextResponse.json({
    ...base,
    employee: { id: String(me.id), name: me.name ?? "You" },
    shifts,
    weekHours: hoursByEmployee(thisWeek)[String(me.id)] ?? 0,
  });
}

export async function POST(req: NextRequest) {
  const c = await scheduleContext(req);
  if (c.error) return c.error;
  const { account, me } = c.ctx;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (b.action !== "accept") return badRequest("Unknown action.");
  if (!me) return NextResponse.json({ error: "You aren't on this account's staff list." }, { status: 404 });
  const { data: settings, error: settingsError } = await supabaseAdmin
    .from("StaffSettings")
    .select("require_shift_acceptance")
    .eq("owner_id", account.ownerId)
    .single();
  if (settingsError) return staffError(settingsError);
  if (!settings.require_shift_acceptance) return badRequest("Shifts don't need accepting on this account.");

  const { data, error } = await supabaseAdmin
    .from("Shift")
    .update({ accepted_at: new Date().toISOString() })
    .eq("owner_id", account.ownerId)
    .eq("employeeId", String(me.id))
    .eq("status", "PUBLISHED")
    .eq("id", String(b.id ?? ""))
    .is("accepted_at", null)
    .select("id");
  if (error) return staffError(error);
  if (!data?.length) return NextResponse.json({ error: "Shift not found, or already accepted." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
