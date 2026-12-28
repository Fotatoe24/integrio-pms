// The shared kiosk tablet (Staffing add-on). Reachable without signing in:
// the device proves itself with the long-lived kiosk cookie the owner gave it
// once, and each person proves themselves with their PIN.
//   GET                                     the device and its people (names, who's in)
//   POST { action: "register", name }       owner, signed in on the tablet: make it a kiosk
//   POST { action: "check", employeeId, pin }            PIN ok? returns their clock
//   POST { action: "punch", employeeId, pin, punch, photo? }
// Only the owner stops a kiosk (Staff setup), so nobody at the tablet can.
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { supabaseAdmin } from "@/lib/supabase-server";
import { badRequest } from "@/lib/addon-server";
import { isOwnerRole } from "@/lib/roles";
import { getAccount, isFeatureEnabled } from "@/lib/server-session";
import { clientIp } from "@/lib/staffing/clock";
import { PUNCHES, clockState, loadClockSettings, recordPunch, whoIsIn, type Punch } from "@/lib/staffing/clock-server";
import { ensureStaffing, staffError, type EmployeeRow } from "@/lib/staffing/server";

export const dynamic = "force-dynamic";

const KIOSK_COOKIE = "integrio-kiosk";
const YEAR_SECONDS = 365 * 24 * 3600;
/** Wrong PINs allowed per person, and per device, in the window. */
const PIN_TRIES_PERSON = 5;
const PIN_TRIES_DEVICE = 20;
const PIN_WINDOW_MIN = 15;

const EMPLOYEE_COLUMNS =
  'id, name, role, "userId", owner_id, pay_type, base_rate, kiosk_pin_hash, can_schedule, can_approve_timesheets, can_approve_leave, color, is_active, rest_days';
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const noStore = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

interface Device {
  id: string;
  owner_id: string;
  name: string;
  last_seen_at: string | null;
}

/** The kiosk this request comes from, if its cookie names a live device on an account with Staffing on. */
async function deviceFor(req: NextRequest): Promise<{ device: Device | null; error?: Response }> {
  const token = req.cookies.get(KIOSK_COOKIE)?.value;
  if (!token || token.length < 32) return { device: null };
  const { data, error } = await supabaseAdmin
    .from("KioskDevice")
    .select("id, owner_id, name, last_seen_at")
    .eq("token_hash", hashToken(token))
    .is("revoked_at", null)
    .maybeSingle<Device>();
  if (error) return { device: null, error: staffError(error) };
  if (!data) return { device: null };
  if (!(await isFeatureEnabled(data.owner_id, "staffing"))) return { device: null, error: json({ error: "Staffing is turned off for this account.", off: true }, 403) };
  // Seen at most every five minutes, not on every tap.
  if (!data.last_seen_at || Date.now() - Date.parse(data.last_seen_at) > 5 * 60_000) {
    await supabaseAdmin.from("KioskDevice").update({ last_seen_at: new Date().toISOString() }).eq("id", data.id);
  }
  return { device: data };
}

export async function GET(req: NextRequest) {
  const { device, error } = await deviceFor(req);
  if (error) return error;
  if (!device) {
    // Not a kiosk yet: say whether the person signed in here may make it one.
    const account = await getAccount(req);
    const canRegister = !!account && isOwnerRole(account.role) && (await isFeatureEnabled(account.ownerId, "staffing"));
    return json({ registered: false, canRegister, ownerName: canRegister ? account!.name : null });
  }
  const [people, inNow, settings, owner] = await Promise.all([
    supabaseAdmin.from("Employee").select("id, name, color, kiosk_pin_hash").eq("owner_id", device.owner_id).eq("is_active", true).order("name"),
    whoIsIn(device.owner_id),
    loadClockSettings(device.owner_id),
    supabaseAdmin.from("User").select("name").eq("id", device.owner_id).maybeSingle(),
  ]);
  if (people.error) return staffError(people.error);
  if (inNow.error) return staffError(inNow.error);
  if (settings.error) return staffError(settings.error);
  const status = new Map(inNow.list.map((x) => [x.employeeId, x.onBreak ? "break" : "in"]));
  return json({
    registered: true,
    device: { name: device.name },
    business: (owner.data?.name as string | undefined) ?? null,
    photo: settings.data.kiosk_photo,
    // Names and who's in only: no pay, no PIN hashes.
    people: (people.data ?? []).map((p) => ({ id: p.id, name: p.name, color: p.color, hasPin: !!p.kiosk_pin_hash, status: status.get(p.id as string) ?? "out" })),
  });
}

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  if (b.action === "register") {
    const account = await getAccount(req);
    if (!account || !isOwnerRole(account.role)) return json({ error: "Sign in as the owner on this device to set it up as a kiosk." }, 403);
    if (!(await isFeatureEnabled(account.ownerId, "staffing"))) return json({ error: "Staffing is turned off for this account." }, 403);
    const setup = await ensureStaffing(account.ownerId);
    if (setup.error) return staffError(setup.error);
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 60) : "";
    if (!name) return badRequest("Name this device, like Front desk tablet.");
    const token = randomBytes(32).toString("base64url");
    const { error } = await supabaseAdmin.from("KioskDevice").insert({ owner_id: account.ownerId, name, token_hash: hashToken(token) });
    if (error) return staffError(error);
    const res = json({ ok: true, name }, 201);
    res.cookies.set(KIOSK_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: YEAR_SECONDS });
    return res;
  }

  const { device, error } = await deviceFor(req);
  if (error) return error;
  if (!device) return json({ error: "This device isn't set up as a kiosk.", registered: false }, 401);

  if (b.action !== "check" && b.action !== "punch") return badRequest("Unknown action.");
  const ownerId = device.owner_id;
  const employeeId = typeof b.employeeId === "string" ? b.employeeId : "";
  const pin = typeof b.pin === "string" ? b.pin : "";
  if (!/^\d{4,6}$/.test(pin)) return badRequest("Enter your 4 to 6 digit PIN.");

  const { data: employee, error: empError } = await supabaseAdmin
    .from("Employee")
    .select(EMPLOYEE_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("id", employeeId)
    .eq("is_active", true)
    .maybeSingle<EmployeeRow>();
  if (empError) return staffError(empError);
  if (!employee) return json({ error: "Pick your name again." }, 404);
  if (!employee.kiosk_pin_hash) return json({ error: "You don't have a PIN yet. Ask the owner to set one in Staff setup." }, 400);

  // Too many wrong PINs, for this person or on this account: wait.
  const since = new Date(Date.now() - PIN_WINDOW_MIN * 60_000).toISOString();
  const { data: tries, error: triesError } = await supabaseAdmin
    .from("KioskAttempt")
    .select('"employeeId", "createdAt"')
    .eq("owner_id", ownerId)
    .gte("createdAt", since);
  if (triesError) return staffError(triesError);
  const mine = (tries ?? []).filter((t) => t.employeeId === employee.id);
  if (mine.length >= PIN_TRIES_PERSON || (tries ?? []).length >= PIN_TRIES_DEVICE) {
    const oldest = Math.min(...(mine.length >= PIN_TRIES_PERSON ? mine : tries ?? []).map((t) => Date.parse(t.createdAt as string)));
    const wait = Math.max(1, Math.ceil((oldest + PIN_WINDOW_MIN * 60_000 - Date.now()) / 60_000));
    return json({ error: `Too many wrong PINs. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`, locked: true }, 429);
  }
  if (!(await bcrypt.compare(pin, employee.kiosk_pin_hash))) {
    await supabaseAdmin.from("KioskAttempt").insert({ owner_id: ownerId, employeeId: employee.id, ip: clientIp(req.headers) });
    const left = PIN_TRIES_PERSON - mine.length - 1;
    return json({ error: left > 0 ? `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.` : "Wrong PIN. Try again later." }, 401);
  }

  if (b.action === "check") {
    const clock = await clockState(ownerId, employee.id);
    return json({ ok: true, name: employee.name, open: clock.open, shift: clock.shift });
  }
  if (!(PUNCHES as readonly string[]).includes(b.punch as string)) return badRequest("Unknown punch.");
  return recordPunch({
    ownerId,
    employee,
    punch: b.punch as Punch,
    source: "KIOSK",
    ip: clientIp(req.headers),
    location: null,
    photo: typeof b.photo === "string" ? b.photo : null,
  });
}
