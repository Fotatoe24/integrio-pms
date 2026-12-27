// Whether a new or edited booking clashes with the unit's other bookings.
// Pure: used by the bookings API (the check that counts) and by the booking
// form (to warn while it's being filled in). Times are absolute instants
// (ISO strings with an offset, as stored in Booking.checkIn / checkOut).
//
// A unit holds one Day (Short) and one Night (Short) stay at once. Any other
// stay (Long, Custom, or one with no stay type, such as an Airbnb import)
// takes the whole unit, and two stays of the same short kind never share it.

export interface ConflictBooking {
  id: string;
  propertyId: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  stayType: string | null;
  status: string;
}

export interface ConflictInput {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  stayType: string | null;
  /** The booking being edited, which can't clash with itself. */
  excludeId?: string | null;
}

/** Bookings that still occupy their unit. */
export function isActiveStay(status: string) {
  return status !== "CANCELLED" && status !== "CHECKED_OUT";
}

/** "day" or "night" for the short stay types; null for anything that takes the whole unit. */
function shortKind(stayType: string | null | undefined): "day" | "night" | null {
  const s = (stayType ?? "").trim().toLowerCase();
  if (!s.includes("(short)")) return null;
  if (s.startsWith("day")) return "day";
  if (s.startsWith("night")) return "night";
  return null;
}

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" });

/** "" when the stay fits, otherwise a sentence saying why it doesn't. */
export function bookingConflict(input: ConflictInput, bookings: ConflictBooking[]): string {
  if (!input.propertyId || !input.checkIn || !input.checkOut) return "";
  const newIn = new Date(input.checkIn).getTime();
  const newOut = new Date(input.checkOut).getTime();
  if (!Number.isFinite(newIn) || !Number.isFinite(newOut)) return "";

  const overlapping = bookings.filter((b) => {
    if (b.id === input.excludeId || b.propertyId !== input.propertyId || !isActiveStay(b.status)) return false;
    const bIn = new Date(b.checkIn).getTime();
    const bOut = new Date(b.checkOut).getTime();
    return newIn < bOut && newOut > bIn;
  });
  if (overlapping.length === 0) return "";

  const kind = shortKind(input.stayType);
  const blocker = overlapping.find((b) => !kind || shortKind(b.stayType) !== (kind === "day" ? "night" : "day"));
  if (blocker) {
    return `Fully booked: clashes with ${blocker.guestName} (${shortDate(blocker.checkIn)} – ${shortDate(blocker.checkOut)}).`;
  }
  if (overlapping.length >= 2) return "Fully booked: a Day and a Night stay already cover these dates.";
  return "";
}
