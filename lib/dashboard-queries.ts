// Server-only: the reads behind the /dashboard pages, each scoped to one
// business account. Served by app/api/dashboard/[query]/route.ts.
//
// Every query starts from the account's own properties, so nothing from
// another account can be returned. Uses the service-role client: never
// import this from a client component.
import { supabaseAdmin } from "@/lib/supabase-server";

// Matches nothing, so `.in(column, ids)` stays valid for an account with
// no properties yet.
const NO_MATCH = "00000000-0000-0000-0000-000000000000";

async function propertyIds(ownerId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from("Property")
    .select("id")
    .eq("owner_id", ownerId);
  if (error) throw error;
  const ids = (data ?? []).map((p) => p.id as string);
  return ids.length ? ids : [NO_MATCH];
}

/** Throws on a Supabase error so the route can answer 500. */
function rows<T>(res: { data: T[] | null; error: unknown }): T[] {
  if (res.error) throw res.error;
  return res.data ?? [];
}

const queries = {
  async overview(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [bookings, payments, checkedIn] = await Promise.all([
      supabaseAdmin.from("Booking").select("id").in("propertyId", ids),
      supabaseAdmin
        .from("Payment")
        .select("amount, Booking!inner(propertyId)")
        .eq("status", "PAID")
        .in("Booking.propertyId", ids),
      supabaseAdmin
        .from("Booking")
        .select("id", { count: "exact", head: true })
        .in("propertyId", ids)
        .eq("status", "CHECKED_IN"),
    ]);
    return {
      properties: ids[0] === NO_MATCH ? 0 : ids.length,
      bookings: rows(bookings).length,
      revenue: rows(payments).reduce((sum, p) => sum + Number(p.amount), 0),
      guests: checkedIn.count ?? 0,
    };
  },

  async properties(ownerId: string) {
    return {
      properties: rows(
        await supabaseAdmin
          .from("Property")
          .select("*")
          .eq("owner_id", ownerId)
          .order("createdAt", { ascending: false })
      ),
    };
  },

  async bookings(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [bookings, properties, receivers] = await Promise.all([
      supabaseAdmin
        .from("Booking")
        .select("*, Property(name), Payment(id, type, amount, status, paidAt, method, receivedBy)")
        .in("propertyId", ids)
        .order("checkIn", { ascending: false }),
      supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
      supabaseAdmin.from("Receiver").select("id, name").eq("owner_id", ownerId),
    ]);
    return {
      bookings: rows(bookings),
      properties: rows(properties),
      receivers: rows(receivers),
    };
  },

  async calendar(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [properties, bookings, cleaning] = await Promise.all([
      supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
      supabaseAdmin
        .from("Booking")
        .select(
          "id, propertyId, guestName, guestCount, checkIn, checkOut, checkInTime, checkOutTime, stayType, status, platform, source, totalFee, Payment(amount, status)"
        )
        .in("propertyId", ids),
      // When each unit was last cleaned, to mark checkouts as cleaned or due.
      supabaseAdmin.from("UnitCleaningStatus").select("propertyId, last_cleaned_at").in("propertyId", ids),
    ]);
    return {
      properties: rows(properties),
      bookings: rows(bookings),
      // Optional extra: the calendar still works without it.
      cleaning: (cleaning.data ?? []) as { propertyId: string; last_cleaned_at: string | null }[],
    };
  },

  async guests(ownerId: string) {
    const ids = await propertyIds(ownerId);
    return {
      bookings: rows(
        await supabaseAdmin
          .from("Booking")
          .select("guestName, guestEmail, guestCount, checkIn, checkOut, status, Property(name)")
          .in("propertyId", ids)
          .not("status", "eq", "CANCELLED")
          .order("checkIn", { ascending: false })
      ),
    };
  },

  async financials(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [payments, bookings] = await Promise.all([
      // Payments have no propertyId of their own: filter through the booking.
      supabaseAdmin
        .from("Payment")
        .select("*, Booking!inner(guestName, checkIn, checkOut, propertyId, Property(name))")
        .in("Booking.propertyId", ids)
        .order("createdAt", { ascending: false }),
      supabaseAdmin
        .from("Booking")
        .select("id, guestName, checkIn, Property(name)")
        .in("propertyId", ids)
        .not("status", "eq", "CANCELLED"),
    ]);
    return { payments: rows(payments), bookings: rows(bookings) };
  },

  async reports(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [bookings, payments] = await Promise.all([
      supabaseAdmin.from("Booking").select("checkIn, checkOut, guestCount, status").in("propertyId", ids),
      supabaseAdmin
        .from("Payment")
        .select("amount, status, paidAt, type, Booking!inner(propertyId)")
        .in("Booking.propertyId", ids)
        .eq("status", "PAID"),
    ]);
    return { bookings: rows(bookings), payments: rows(payments) };
  },

  async ical(ownerId: string) {
    const properties = rows(
      await supabaseAdmin
        .from("Property")
        .select("id, name, airbnbIcalUrl, ourIcalToken, autoSyncEnabled, lastSyncedAt, lastSyncStatus")
        .eq("owner_id", ownerId)
        .order("name")
    );
    // Latest feed fetch per property (when Airbnb last pulled our iCal link).
    const latest = new Map<string, { fetchedAt: string; userAgent: string }>();
    if (properties.length) {
      const { data: logs } = await supabaseAdmin
        .from("IcalFetchLog")
        .select("propertyId, fetchedAt, userAgent")
        .in("propertyId", properties.map((p) => p.id))
        .order("fetchedAt", { ascending: false })
        .limit(1000);
      for (const log of logs ?? []) {
        if (!latest.has(log.propertyId)) {
          latest.set(log.propertyId, { fetchedAt: log.fetchedAt, userAgent: log.userAgent });
        }
      }
    }
    return {
      properties: properties.map((p) => ({ ...p, lastSync: latest.get(p.id) ?? null })),
    };
  },

  /** Per-property auto-sync switches on the Settings page. */
  async "sync-settings"(ownerId: string) {
    return {
      properties: rows(
        await supabaseAdmin
          .from("Property")
          .select("id, name, airbnbIcalUrl, autoSyncEnabled, lastSyncedAt, lastSyncStatus")
          .eq("owner_id", ownerId)
          .order("name")
      ),
    };
  },
};

export type DashboardQuery = keyof typeof queries;
export type DashboardResult<Q extends DashboardQuery> = Awaited<ReturnType<(typeof queries)[Q]>>;

export function isDashboardQuery(name: string): name is DashboardQuery {
  return Object.prototype.hasOwnProperty.call(queries, name);
}

export function runDashboardQuery(name: DashboardQuery, ownerId: string) {
  return queries[name](ownerId);
}
