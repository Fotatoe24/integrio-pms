// Server-only: the reads behind the /dashboard pages, each scoped to one
// business account. Served by app/api/dashboard/[query]/route.ts.
//
// Every query starts from the account's own properties, so nothing from
// another account can be returned. Uses the service-role client: never
// import this from a client component.
import { supabaseAdmin } from "@/lib/supabase-server";
import { canAccess } from "@/lib/roles";
import { incomeSince, manilaDate, type IncomeRow } from "@/lib/income";
import { addonIncome, calendarEvents, roomCharges, roomIncome } from "@/lib/addon-money";
import { readAll } from "@/lib/read-all";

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

/**
 * Money from every source over the last 12 months, for Financials,
 * Reports and the Receivers page. pos/banquet say whether to show those
 * sources at all (feature on and set up).
 */
async function income(ownerId: string, ids: string[]) {
  const today = manilaDate(Date.now());
  const since = incomeSince(today);
  const [rooms, addons] = await Promise.all([roomIncome(ids, since), addonIncome(ownerId, since)]);
  const rows: IncomeRow[] = [...rooms, ...addons.rows];
  return { today, rows, pos: addons.pos, banquet: addons.banquet };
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
      supabaseAdmin.from("Booking").select("id", { count: "exact", head: true }).in("propertyId", ids),
      readAll<{ amount: number; type: string }>((a, b) =>
        supabaseAdmin
          .from("Payment")
          .select("amount, type, Booking!inner(propertyId)")
          .eq("status", "PAID")
          .in("Booking.propertyId", ids)
          .order("id")
          .range(a, b)
      ),
      supabaseAdmin
        .from("Booking")
        .select("id", { count: "exact", head: true })
        .in("propertyId", ids)
        .eq("status", "CHECKED_IN"),
    ]);
    if (bookings.error) throw bookings.error;
    return {
      properties: ids[0] === NO_MATCH ? 0 : ids.length,
      bookings: bookings.count ?? 0,
      // Refunds are money paid back, as on Financials.
      revenue: payments.reduce((sum, p) => sum + (p.type === "REFUND" ? -1 : 1) * Number(p.amount), 0),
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
    const [bookings, properties, receivers, charges] = await Promise.all([
      readAll((a, b) =>
        supabaseAdmin
          .from("Booking")
          .select("*, Property(name), Payment(id, type, amount, status, paidAt, method, receivedBy)")
          .in("propertyId", ids)
          .order("checkIn", { ascending: false })
          .order("id")
          .range(a, b)
      ),
      supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
      supabaseAdmin.from("Receiver").select("id, name").eq("owner_id", ownerId),
      // Open restaurant tabs charged to each stay (POS add-on).
      roomCharges(ownerId),
    ]);
    return {
      bookings,
      properties: rows(properties),
      receivers: rows(receivers),
      roomCharges: charges,
    };
  },

  async calendar(ownerId: string, role?: string | null) {
    const ids = await propertyIds(ownerId);
    const [properties, bookings, cleaning, banquets] = await Promise.all([
      supabaseAdmin.from("Property").select("id, name").eq("owner_id", ownerId).order("name"),
      readAll((a, b) =>
        supabaseAdmin
          .from("Booking")
          .select(
            "id, propertyId, guestName, guestCount, checkIn, checkOut, checkInTime, checkOutTime, stayType, status, platform, source, totalFee, Payment(amount, status)"
          )
          .in("propertyId", ids)
          .order("id")
          .range(a, b)
      ),
      // When each unit was last cleaned, to mark checkouts as cleaned or due.
      supabaseAdmin.from("UnitCleaningStatus").select("propertyId, last_cleaned_at").in("propertyId", ids),
      // Banquet events, only for roles that can open Banquets.
      canAccess(role, "/banquets") ? calendarEvents(ownerId) : Promise.resolve(null),
    ]);
    return {
      properties: rows(properties),
      bookings,
      // Optional extra: the calendar still works without it.
      cleaning: (cleaning.data ?? []) as { propertyId: string; last_cleaned_at: string | null }[],
      banquets,
    };
  },

  async guests(ownerId: string) {
    const ids = await propertyIds(ownerId);
    return {
      bookings: await readAll((a, b) =>
        supabaseAdmin
          .from("Booking")
          .select("guestName, guestEmail, guestCount, checkIn, checkOut, status, Property(name)")
          .in("propertyId", ids)
          .not("status", "eq", "CANCELLED")
          .order("checkIn", { ascending: false })
          .order("id")
          .range(a, b)
      ),
    };
  },

  async financials(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [payments, bookings] = await Promise.all([
      // Payments have no propertyId of their own: filter through the booking.
      readAll((a, b) =>
        supabaseAdmin
          .from("Payment")
          .select("*, Booking!inner(guestName, checkIn, checkOut, propertyId, Property(name))")
          .in("Booking.propertyId", ids)
          .order("createdAt", { ascending: false })
          .order("id")
          .range(a, b)
      ),
      readAll((a, b) =>
        supabaseAdmin
          .from("Booking")
          .select("id, guestName, checkIn, Property(name)")
          .in("propertyId", ids)
          .not("status", "eq", "CANCELLED")
          .order("id")
          .range(a, b)
      ),
    ]);
    return { payments, bookings, income: await income(ownerId, ids) };
  },

  async reports(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [bookings, payments] = await Promise.all([
      readAll((a, b) =>
        supabaseAdmin
          .from("Booking")
          .select("checkIn, checkOut, guestCount, status")
          .in("propertyId", ids)
          .order("id")
          .range(a, b)
      ),
      readAll((a, b) =>
        supabaseAdmin
          .from("Payment")
          .select("amount, status, paidAt, type, Booking!inner(propertyId)")
          .in("Booking.propertyId", ids)
          .eq("status", "PAID")
          .order("id")
          .range(a, b)
      ),
    ]);
    return { bookings, payments, income: await income(ownerId, ids) };
  },

  /** What each receiver collected, from every source (Receivers page). */
  async collections(ownerId: string) {
    const ids = await propertyIds(ownerId);
    const [receivers, money] = await Promise.all([
      supabaseAdmin.from("Receiver").select("id, name").eq("owner_id", ownerId).order("name"),
      income(ownerId, ids),
    ]);
    return { receivers: rows(receivers), income: money };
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

export function runDashboardQuery(name: DashboardQuery, ownerId: string, role?: string | null) {
  return queries[name](ownerId, role);
}
