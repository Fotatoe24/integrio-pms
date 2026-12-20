// Whether a unit is free for a stay, for an account. Server only: reads the
// account's units and their bookings around the requested dates, then runs the
// shared clash rule (lib/booking-conflict.ts). When the unit is taken it says
// what's still possible, the way the booking bot does: another stay type on
// the same unit, or other units that are free for the same stay.
import { supabaseAdmin } from "@/lib/supabase-server";
import { bookingConflict, type ConflictBooking } from "@/lib/booking-conflict";
import { PRESET_STAY_TYPES, addDays, STAY_TYPES, formatDay, manilaDate, manilaInstant, stayLabel } from "@/lib/booking-rates";

export interface AvailabilityQuery {
  propertyId: string;
  /** ISO instants. */
  checkIn: string;
  checkOut: string;
  stayType: string | null;
  /** The booking being edited. */
  excludeId?: string | null;
}

export interface Availability {
  available: boolean;
  /** One sentence: why it's free or why it isn't. */
  message: string;
  /** Other stay types that fit on the same unit and dates. */
  openStayTypes: string[];
  /** Other units free for the same stay. */
  otherUnits: { id: string; name: string }[];
}

const DAY = 86_400_000;

/** Validates the query; a string is the problem with it. */
export function readAvailabilityQuery(body: Record<string, unknown>): AvailabilityQuery | string {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const propertyId = text(body.propertyId);
  const checkIn = text(body.checkIn);
  const checkOut = text(body.checkOut);
  if (!propertyId) return "Choose a unit.";
  const inMs = Date.parse(checkIn);
  const outMs = Date.parse(checkOut);
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs)) return "Choose the check-in and check-out dates.";
  if (outMs <= inMs) return "Check-out must be after check-in.";
  if (outMs - inMs > 120 * DAY) return "That stay is longer than 120 days.";
  return { propertyId, checkIn, checkOut, stayType: text(body.stayType) || null, excludeId: text(body.excludeId) || null };
}

/**
 * Checks `q` against the account's bookings. Returns null when the unit isn't
 * one of the account's.
 */
export async function checkAvailability(ownerId: string, q: AvailabilityQuery): Promise<Availability | null> {
  const { data: units, error: unitError } = await supabaseAdmin
    .from("Property")
    .select("id, name")
    .eq("owner_id", ownerId)
    .order("name", { ascending: true });
  if (unitError) throw new Error(unitError.message);
  const unit = (units ?? []).find((u) => u.id === q.propertyId);
  if (!unit) return null;

  // A day either side, so other stay types on the same dates are covered too.
  const from = new Date(Date.parse(q.checkIn) - DAY).toISOString();
  const to = new Date(Date.parse(q.checkOut) + DAY).toISOString();
  const { data, error } = await supabaseAdmin
    .from("Booking")
    .select("id, propertyId, guestName, checkIn, checkOut, stayType, status")
    .in("propertyId", (units ?? []).map((u) => u.id))
    .lt("checkIn", to)
    .gt("checkOut", from);
  if (error) throw new Error(error.message);
  const bookings = (data ?? []) as ConflictBooking[];

  const clash = (propertyId: string, checkIn: string, checkOut: string, stayType: string | null) =>
    bookingConflict({ propertyId, checkIn, checkOut, stayType, excludeId: q.excludeId }, bookings);

  const otherUnits = (units ?? [])
    .filter((u) => u.id !== unit.id && !clash(u.id, q.checkIn, q.checkOut, q.stayType))
    .map((u) => ({ id: u.id as string, name: u.name as string }));

  const conflict = clash(unit.id, q.checkIn, q.checkOut, q.stayType);
  const when = sameDay(q) ? formatDay(q.checkIn) : `${formatDay(q.checkIn)} – ${formatDay(q.checkOut)}`;
  if (!conflict) {
    return {
      available: true,
      message: `${unit.name} is free for ${stayLabel(q.stayType)} on ${when}.`,
      openStayTypes: [],
      otherUnits,
    };
  }

  // The same dates with the other preset stay types, at their usual times.
  const inDate = manilaDate(q.checkIn);
  const openStayTypes = PRESET_STAY_TYPES.filter((s) => s !== q.stayType).filter((s) => {
    const r = STAY_TYPES[s];
    const outDate = r.overnight ? addDays(inDate, 1) : inDate;
    const cin = manilaInstant(inDate, r.checkIn);
    const cout = manilaInstant(outDate, r.checkOut);
    return cin && cout && !clash(unit.id, cin, cout, s);
  });

  return { available: false, message: conflict, openStayTypes, otherUnits };
}

const sameDay = (q: AvailabilityQuery) => manilaDate(q.checkIn) === manilaDate(q.checkOut);
