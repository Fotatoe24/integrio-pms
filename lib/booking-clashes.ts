// Bookings already in the data that clash with each other on the same unit.
// The bookings API and the database refuse new clashes, but an Airbnb import
// is never refused (that guest has already booked on Airbnb), so it can land
// on top of a direct booking made before the calendars synced. This finds
// those so the Bookings page and the calendar can flag them. Pure: safe to
// import from client code.
import { bookingConflict, isActiveStay, type ConflictBooking } from "./booking-conflict";

/**
 * For each booking that clashes, the bookings it clashes with. Only stays
 * that still hold their unit and haven't ended by `now` are looked at.
 */
export function findClashes<T extends ConflictBooking>(bookings: T[], now = Date.now()): Map<string, T[]> {
  const out = new Map<string, T[]>();
  const byUnit = new Map<string, T[]>();
  for (const b of bookings) {
    if (!isActiveStay(b.status) || !(Date.parse(b.checkOut) > now)) continue;
    byUnit.set(b.propertyId, [...(byUnit.get(b.propertyId) ?? []), b]);
  }
  const add = (a: T, b: T) => out.set(a.id, [...(out.get(a.id) ?? []), b]);
  for (const list of byUnit.values()) {
    list.sort((a, b) => Date.parse(a.checkIn) - Date.parse(b.checkIn));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (Date.parse(b.checkIn) >= Date.parse(a.checkOut)) break; // sorted: nothing later overlaps a
        if (bookingConflict({ ...a, excludeId: a.id }, [b])) {
          add(a, b);
          add(b, a);
        }
      }
    }
  }
  return out;
}

/** Pairs of clashing bookings, each pair once, earliest first. */
export function clashPairs<T extends ConflictBooking>(clashes: Map<string, T[]>, bookings: T[]): [T, T][] {
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const pairs: [T, T][] = [];
  for (const [id, others] of clashes) {
    const a = byId.get(id);
    if (!a) continue;
    for (const b of others) {
      const key = [a.id, b.id].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push(Date.parse(a.checkIn) <= Date.parse(b.checkIn) ? [a, b] : [b, a]);
    }
  }
  return pairs.sort((x, y) => Date.parse(x[0].checkIn) - Date.parse(y[0].checkIn));
}
