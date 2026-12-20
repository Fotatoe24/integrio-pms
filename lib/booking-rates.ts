// Stay types, prices and Manila-time helpers shared by the booking form, the
// bookings list and the availability check. Pure: safe in the browser and on
// the server. All times are Philippine time (UTC+8, no daylight saving).

export interface StayRate {
  hours: number;
  checkIn: string;
  checkOut: string;
  weekday: number;
  weekend: number;
  /** Nights between the check-in date and the check-out date. */
  overnight: boolean;
  short: string;
}

export const STAY_TYPES: Record<string, StayRate> = {
  "Day (Short) 8AM-8PM": { hours: 12, checkIn: "8:00 AM", checkOut: "8:00 PM", weekday: 1499, weekend: 1699, overnight: false, short: "Day" },
  "Night (Short) 9PM-7AM": { hours: 10, checkIn: "9:00 PM", checkOut: "7:00 AM", weekday: 1199, weekend: 1299, overnight: true, short: "Night" },
  "Day (Long) 2PM-11AM": { hours: 21, checkIn: "2:00 PM", checkOut: "11:00 AM", weekday: 1699, weekend: 1899, overnight: true, short: "Day + Night" },
  Custom: { hours: 0, checkIn: "", checkOut: "", weekday: 0, weekend: 0, overnight: false, short: "Custom" },
};

export const STAY_TYPE_NAMES = Object.keys(STAY_TYPES);
export const PRESET_STAY_TYPES = STAY_TYPE_NAMES.filter((s) => s !== "Custom");

export const PLATFORMS = ["Facebook", "TikTok", "Airbnb", "Direct", "Walk-in"];
export const PAY_METHODS = ["Cash", "GCash", "Bank Transfer", "Maya"];
export const BOOKING_STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN", "CHECKED_OUT", "CANCELLED"] as const;

export const TZ = "Asia/Manila";
const OFFSET = "+08:00";
const DAY = 86_400_000;

/** "8:00 PM" → [20, 0]; null when it isn't a time. */
export function parseClock(time: string | null | undefined): [number, number] | null {
  const m = (time ?? "").trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h < 1 || h > 12 || min > 59) return null;
  const pm = m[3].toUpperCase() === "PM";
  if (pm && h !== 12) h += 12;
  if (!pm && h === 12) h = 0;
  return [h, min];
}

/** A Manila date ("2026-12-20") and clock time as an ISO instant; "" if either is missing or bad. */
export function manilaInstant(date: string, time: string | null | undefined): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const clock = parseClock(time) ?? (time ? null : [0, 0]);
  if (!clock) return "";
  const hh = String(clock[0]).padStart(2, "0");
  const mm = String(clock[1]).padStart(2, "0");
  const ms = Date.parse(`${date}T${hh}:${mm}:00${OFFSET}`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

/** The Manila calendar date of an instant, as "2026-12-20". */
export function manilaDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Today's date in Manila. */
export function manilaToday(): string {
  return manilaDate(new Date().toISOString());
}

/** "2026-12-20" plus n days. */
export function addDays(date: string, n: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? new Date(ms + n * DAY).toISOString().slice(0, 10) : "";
}

const isWeekendDate = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 5 || d === 6 || d === 0; // Fri, Sat, Sun nights
};

/** Times, hours and price for a preset stay type over the given dates; {} for Custom. */
export function priceStay(stayType: string, checkIn: string, checkOut: string) {
  const rate = STAY_TYPES[stayType];
  if (!rate || stayType === "Custom") return {};
  const times = { checkInTime: rate.checkIn, checkOutTime: rate.checkOut };
  if (!checkIn) return { ...times, hoursStayed: rate.hours, totalFee: rate.weekday };
  const span = checkOut ? Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / DAY) : 0;
  const units = Math.max(1, Number.isFinite(span) ? span : 1);
  let totalFee = 0;
  for (let i = 0; i < units; i++) totalFee += isWeekendDate(addDays(checkIn, i)) ? rate.weekend : rate.weekday;
  return { ...times, hoursStayed: rate.hours * units, totalFee };
}

/** The usual check-out date for a stay type that starts on `checkIn`. */
export function defaultCheckOut(stayType: string, checkIn: string): string {
  if (!checkIn) return "";
  return STAY_TYPES[stayType]?.overnight ? addDays(checkIn, 1) : checkIn;
}

/** "Sat, Dec 20" in Manila. */
export function formatDay(iso: string, opts: { year?: boolean; weekday?: boolean } = {}) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleDateString("en-PH", {
    timeZone: TZ,
    month: "short",
    day: "numeric",
    ...(opts.weekday === false ? {} : { weekday: "short" }),
    ...(opts.year ? { year: "numeric" } : {}),
  });
}

/** "2:00 PM" in Manila. */
export function formatClock(iso: string) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleTimeString("en-PH", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}

/** "Day (Long)" from "Day (Long) 2PM-11AM". */
export function stayLabel(stayType: string | null | undefined) {
  if (!stayType) return "Stay";
  const label = stayType.replace(/\s+\d{1,2}(AM|PM)-\d{1,2}(AM|PM)$/i, "");
  return label.charAt(0).toUpperCase() + label.slice(1);
}
