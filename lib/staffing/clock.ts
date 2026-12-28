// Pure time-clock rules: where a punch may come from, which shift it belongs
// to, whether it's late, and when a forgotten clock-out is closed.
// No I/O here so it can be unit tested (lib/staffing/clock.test.mjs).

const MIN = 60_000;
const HOUR = 3_600_000;
const MANILA = 8 * HOUR; // UTC+8, no daylight saving

/** A shift can be clocked into from this long before it starts. */
export const EARLY_WINDOW_MIN = 120;
/** Clocking in more than this early tells the owner. */
export const EARLY_ALERT_MIN = 15;
/** A published shift with no clock-in this long after its start is a no-show. */
export const NO_SHOW_AFTER_MIN = 15;
/** An open punch is closed this long after its shift ends. */
export const AUTO_AFTER_SHIFT_HOURS = 4;
/** No punch stays open longer than this. */
export const MAX_OPEN_HOURS = 16;

// ── Location ─────────────────────────────────────────────────────────────

export interface Fence {
  propertyId: string | null;
  lat: number;
  lng: number;
  radiusM: number;
}

/** Distance in metres between two points on the earth (haversine). */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Reads the stored geofence column (snake_case JSON) into fences, dropping bad entries. */
export function readFences(raw: unknown): Fence[] {
  if (!Array.isArray(raw)) return [];
  const out: Fence[] = [];
  for (const f of raw) {
    if (!f || typeof f !== "object") continue;
    const o = f as Record<string, unknown>;
    const lat = Number(o.lat);
    const lng = Number(o.lng);
    const radiusM = Number(o.radius_m ?? o.radiusM);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusM) || radiusM <= 0) continue;
    out.push({ propertyId: typeof o.propertyId === "string" && o.propertyId ? o.propertyId : null, lat, lng, radiusM });
  }
  return out;
}

export type FenceResult = { ok: true; fence: Fence | null } | { ok: false; reason: "no_location" | "too_far"; nearest?: { fence: Fence; meters: number } };

/**
 * Whether a punch at `at` is inside the allowed areas. No fences: anywhere.
 * A shift at a unit that has its own fence must be clocked at that fence.
 */
export function checkFences(fences: Fence[], at: { lat: number; lng: number } | null, shiftPropertyId: string | null = null): FenceResult {
  if (!fences.length) return { ok: true, fence: null };
  if (!at || !Number.isFinite(at.lat) || !Number.isFinite(at.lng)) return { ok: false, reason: "no_location" };
  const own = shiftPropertyId ? fences.filter((f) => f.propertyId === shiftPropertyId) : [];
  const pool = own.length ? own : fences;
  let nearest: { fence: Fence; meters: number } | undefined;
  for (const fence of pool) {
    const meters = distanceMeters(at, fence);
    if (meters <= fence.radiusM) return { ok: true, fence };
    if (!nearest || meters < nearest.meters) nearest = { fence, meters };
  }
  return { ok: false, reason: "too_far", nearest };
}

// ── Network ──────────────────────────────────────────────────────────────

function ipv4ToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/** Expands an IPv6 address to 8 groups of 16 bits, or null. */
function ipv6Groups(ip: string): number[] | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || (ip.match(/::/g) ?? []).length > 1) return null;
  const [head, tail] = ip.includes("::") ? ip.split("::") : [ip, null];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const fill = tail === null ? 0 : 8 - h.length - t.length;
  if (fill < 0 || (tail === null && h.length !== 8)) return null;
  const groups = [...h, ...Array(fill).fill("0"), ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

/** Strips an IPv4-mapped IPv6 prefix ("::ffff:203.0.113.7"). */
export function normalizeIp(ip: string) {
  const s = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  return mapped ? mapped[1] : s;
}

/** Whether `ip` matches one of the addresses or CIDR ranges. An empty list allows anything. */
export function ipAllowed(ip: string | null | undefined, list: string[]) {
  if (!list.length) return true;
  if (!ip) return false;
  const addr = normalizeIp(ip);
  for (const entry of list) {
    const [base, bitsText] = entry.trim().toLowerCase().split("/");
    const net = normalizeIp(base);
    const v4 = ipv4ToInt(addr);
    const n4 = ipv4ToInt(net);
    if (v4 !== null && n4 !== null) {
      const bits = bitsText === undefined ? 32 : Number(bitsText);
      if (!Number.isInteger(bits) || bits < 0 || bits > 32) continue;
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      if (((v4 & mask) >>> 0) === ((n4 & mask) >>> 0)) return true;
      continue;
    }
    const a6 = ipv6Groups(addr);
    const n6 = ipv6Groups(net);
    if (!a6 || !n6) continue;
    const bits = bitsText === undefined ? 128 : Number(bitsText);
    if (!Number.isInteger(bits) || bits < 0 || bits > 128) continue;
    let left = bits;
    let same = true;
    for (let i = 0; i < 8 && left > 0; i++, left -= 16) {
      const take = Math.min(16, left);
      const mask = (0xffff << (16 - take)) & 0xffff;
      if ((a6[i] & mask) !== (n6[i] & mask)) {
        same = false;
        break;
      }
    }
    if (same) return true;
  }
  return false;
}

/** The caller's address from the proxy headers (Vercel sets x-forwarded-for). */
export function clientIp(headers: { get(name: string): string | null }) {
  const fwd = headers.get("x-forwarded-for");
  if (fwd) return normalizeIp(fwd.split(",")[0]);
  const real = headers.get("x-real-ip");
  return real ? normalizeIp(real) : null;
}

// ── Shifts ───────────────────────────────────────────────────────────────

export interface ClockShift {
  id: string;
  startsAt: string;
  endsAt: string;
  propertyId?: string | null;
}

/**
 * The shift a clock-in at `now` belongs to: one that has started (or starts
 * within the early window) and hasn't ended. Several: the one starting nearest now.
 */
export function shiftForPunch<T extends ClockShift>(shifts: T[], now: number, taken: Set<string> = new Set()): T | null {
  let best: T | null = null;
  let bestGap = Infinity;
  for (const s of shifts) {
    if (taken.has(s.id)) continue;
    const start = Date.parse(s.startsAt);
    const end = Date.parse(s.endsAt);
    if (now < start - EARLY_WINDOW_MIN * MIN || now >= end) continue;
    const gap = Math.abs(now - start);
    if (gap < bestGap) {
      best = s;
      bestGap = gap;
    }
  }
  return best;
}

/** Minutes late (0 when on time or within the grace minutes). */
export function minutesLate(startsAt: string, clockIn: number, graceMinutes: number) {
  const late = (clockIn - Date.parse(startsAt)) / MIN;
  return late > graceMinutes ? Math.floor(late) : 0;
}

/** Minutes early (0 unless more than the alert threshold). */
export function minutesEarly(startsAt: string, clockIn: number) {
  const early = (Date.parse(startsAt) - clockIn) / MIN;
  return early > EARLY_ALERT_MIN ? Math.floor(early) : 0;
}

// ── Breaks and hours ─────────────────────────────────────────────────────

export interface ClockBreak {
  startedAt: string;
  endedAt: string | null;
  paid?: boolean;
}

/** Unpaid break minutes, counting an open break up to `until`. */
export function breakMinutes(breaks: ClockBreak[], until: number) {
  let ms = 0;
  for (const b of breaks) {
    if (b.paid) continue;
    const start = Date.parse(b.startedAt);
    const end = b.endedAt ? Date.parse(b.endedAt) : until;
    if (end > start) ms += Math.min(end, until) - start;
  }
  return Math.round(ms / MIN);
}

/** Paid hours of a punch (to two decimals), open punches counted up to `now`. */
export function workedHours(clockIn: string, clockOut: string | null, breakMins: number, now: number) {
  const end = clockOut ? Date.parse(clockOut) : now;
  const mins = Math.max(0, (end - Date.parse(clockIn)) / MIN - breakMins);
  return Math.round((mins / 60) * 100) / 100;
}

// ── Forgotten clock-outs ─────────────────────────────────────────────────

/** The first time-of-day `hhmm` (Manila) strictly after `after`. */
export function nextManilaTime(after: number, hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const local = new Date(after + MANILA);
  let at = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) - MANILA;
  if (at <= after) at += 24 * HOUR;
  return at;
}

/**
 * When an open punch should be closed if nobody clocks out: the earliest of
 * the owner's auto clock-out time, the shift's end plus a margin, and a hard cap.
 */
export function autoCloseAt(clockIn: string, shiftEndsAt: string | null, autoClockoutTime: string | null) {
  const start = Date.parse(clockIn);
  const options = [start + MAX_OPEN_HOURS * HOUR];
  if (shiftEndsAt) options.push(Math.max(start + MIN, Date.parse(shiftEndsAt) + AUTO_AFTER_SHIFT_HOURS * HOUR));
  if (autoClockoutTime && /^\d{2}:\d{2}/.test(autoClockoutTime)) options.push(nextManilaTime(start, autoClockoutTime.slice(0, 5)));
  return Math.min(...options);
}

// ── No-shows ─────────────────────────────────────────────────────────────

export interface NoShowShift extends ClockShift {
  employeeId: string | null;
}

/**
 * Published shifts that started more than NO_SHOW_AFTER_MIN ago (and less
 * than `lookbackHours` ago) with no clock-in by their person. A punch counts
 * when it's linked to the shift or starts between the early window and the
 * shift's end.
 */
export function noShows<T extends NoShowShift>(
  shifts: T[],
  entries: { employeeId: string; shiftId: string | null; clockIn: string }[],
  now: number,
  lookbackHours = 12
): T[] {
  return shifts.filter((s) => {
    if (!s.employeeId) return false;
    const start = Date.parse(s.startsAt);
    if (now - start < NO_SHOW_AFTER_MIN * MIN || now - start > lookbackHours * HOUR) return false;
    const end = Date.parse(s.endsAt);
    return !entries.some(
      (e) =>
        e.shiftId === s.id ||
        (e.employeeId === s.employeeId && Date.parse(e.clockIn) >= start - EARLY_WINDOW_MIN * MIN && Date.parse(e.clockIn) < end)
    );
  });
}
