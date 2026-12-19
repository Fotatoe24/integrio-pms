// Server-only: the add-ons' money as seen from the rest of the app
// (Financials, Reports, Receivers, booking balances, the calendar).
// Every read is scoped to one account and only runs when that account has
// the feature on; a missing add-on table (migration not run) counts as off.
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccountFeatures } from "@/lib/server-session";
import type { IncomeRow } from "@/lib/income";
import { incomeSince, manilaDate } from "@/lib/income";

type DbError = { code?: string; message?: string } | null;

const PAGE = 1000;

function missingTable(error: DbError) {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

/**
 * Reads every page of a query (PostgREST returns at most 1000 rows at a
 * time). Returns null when the table doesn't exist yet.
 */
async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError }>
): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (missingTable(error)) return null;
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

/** Start of a Manila day as a timestamp filter. */
function manilaStart(date: string) {
  return `${date}T00:00:00+08:00`;
}

async function receiverNames(ownerId: string) {
  const { data } = await supabaseAdmin.from("Receiver").select("id, name").eq("owner_id", ownerId);
  return new Map((data ?? []).map((r) => [r.id as string, r.name as string]));
}

export interface AddonIncome {
  rows: IncomeRow[];
  /** Feature on and its tables present: show this source. */
  pos: boolean;
  banquet: boolean;
}

/** Paid POS orders and banquet payments since a Manila date. */
export async function addonIncome(ownerId: string, since: string): Promise<AddonIncome> {
  const features = await getAccountFeatures(ownerId);
  if (!features.pos && !features.banquet) return { rows: [], pos: false, banquet: false };
  const names = await receiverNames(ownerId);
  const nameOf = (id: string | null) => (id ? names.get(id) ?? null : null);

  const [orders, payments] = await Promise.all([
    features.pos
      ? readAll<{ paidAt: string; total: number; receiver_id: string | null }>((a, b) =>
          supabaseAdmin
            .from("PosOrder")
            .select("paidAt, total, receiver_id")
            .eq("owner_id", ownerId)
            .eq("status", "PAID")
            .gte("paidAt", manilaStart(since))
            .order("paidAt", { ascending: true })
            .range(a, b)
        )
      : Promise.resolve(null),
    features.banquet
      ? readAll<{ paid_on: string; kind: string; amount: number; receiver_id: string | null }>((a, b) =>
          supabaseAdmin
            .from("BanquetPayment")
            .select("paid_on, kind, amount, receiver_id")
            .eq("owner_id", ownerId)
            .gte("paid_on", since)
            .order("paid_on", { ascending: true })
            .range(a, b)
        )
      : Promise.resolve(null),
  ]);

  const rows: IncomeRow[] = [];
  for (const o of orders ?? []) {
    rows.push({ source: "pos", date: manilaDate(o.paidAt), amount: Number(o.total), receiver: nameOf(o.receiver_id) });
  }
  for (const p of payments ?? []) {
    const amount = Number(p.amount);
    rows.push({
      source: "banquet",
      date: p.paid_on,
      amount: p.kind === "REFUND" ? -amount : amount,
      receiver: nameOf(p.receiver_id),
    });
  }
  return { rows, pos: orders !== null, banquet: payments !== null };
}

/** Paid room payments since a Manila date, for the given properties. */
export async function roomIncome(propertyIds: string[], since: string): Promise<IncomeRow[]> {
  const payments =
    (await readAll<{ amount: number; type: string; paidAt: string | null; receivedBy: string | null }>((a, b) =>
      supabaseAdmin
        .from("Payment")
        .select("amount, type, paidAt, receivedBy, Booking!inner(propertyId)")
        .in("Booking.propertyId", propertyIds)
        .eq("status", "PAID")
        .gte("paidAt", manilaStart(since))
        .order("paidAt", { ascending: true })
        .range(a, b)
    )) ?? [];
  return payments
    .filter((p) => p.paidAt)
    .map((p) => {
      const amount = Number(p.amount);
      return {
        source: "rooms" as const,
        date: manilaDate(p.paidAt as string),
        amount: p.type === "REFUND" ? -amount : amount,
        receiver: p.receivedBy,
      };
    });
}

export interface RoomCharges {
  count: number;
  amount: number;
  orders: { id: string; order_no: number; total: number; createdAt: string }[];
}

/**
 * Open POS tabs linked to a stay ("charged to the room"), per booking.
 * Empty when POS is off or not set up.
 */
export async function roomCharges(ownerId: string): Promise<Record<string, RoomCharges>> {
  const features = await getAccountFeatures(ownerId);
  if (!features.pos) return {};
  const open = await readAll<{ id: string; bookingId: string; order_no: number; total: number; createdAt: string }>(
    (a, b) =>
      supabaseAdmin
        .from("PosOrder")
        .select('id, "bookingId", order_no, total, "createdAt"')
        .eq("owner_id", ownerId)
        .eq("status", "OPEN")
        .not("bookingId", "is", null)
        .order("order_no", { ascending: true })
        .range(a, b)
  );
  const out: Record<string, RoomCharges> = {};
  for (const o of open ?? []) {
    const c = (out[o.bookingId] ??= { count: 0, amount: 0, orders: [] });
    c.count += 1;
    c.amount += Number(o.total);
    c.orders.push({ id: o.id, order_no: o.order_no, total: Number(o.total), createdAt: o.createdAt });
  }
  return out;
}

export interface CalendarEvent {
  id: string;
  venue_id: string;
  client_name: string;
  event_type: string | null;
  event_date: string;
  start_time: string;
  end_time: string;
  pax: number | null;
  status: string;
}

/**
 * Banquet venues and their inquiry/confirmed/completed events for the
 * calendar. No fees or payments: the calendar is also seen by staff who
 * don't handle banquet money. Null when Banquets is off or not set up.
 */
export async function calendarEvents(
  ownerId: string
): Promise<{ venues: { id: string; name: string; capacity: number | null }[]; events: CalendarEvent[] } | null> {
  const features = await getAccountFeatures(ownerId);
  if (!features.banquet) return null;
  const venues = await readAll<{ id: string; name: string; capacity: number | null; is_active: boolean }>((a, b) =>
    supabaseAdmin
      .from("BanquetVenue")
      .select("id, name, capacity, is_active")
      .eq("owner_id", ownerId)
      .order("name", { ascending: true })
      .range(a, b)
  );
  if (venues === null) return null;
  const events = await readAll<CalendarEvent>((a, b) =>
    supabaseAdmin
      .from("BanquetEvent")
      .select("id, venue_id, client_name, event_type, event_date, start_time, end_time, pax, status")
      .eq("owner_id", ownerId)
      .neq("status", "CANCELLED")
      .gte("event_date", incomeSince())
      .order("event_date", { ascending: true })
      .range(a, b)
  );
  if (events === null) return null;
  // Only the fields the calendar shows, never fees.
  const safe = events.map((e) => ({
    id: e.id,
    venue_id: e.venue_id,
    client_name: e.client_name,
    event_type: e.event_type,
    event_date: e.event_date,
    start_time: e.start_time,
    end_time: e.end_time,
    pax: e.pax,
    status: e.status,
  }));
  // Inactive venues stay on the calendar only while they still have events.
  const used = new Set(events.map((e) => e.venue_id));
  return {
    venues: venues.filter((v) => v.is_active || used.has(v.id)).map(({ id, name, capacity }) => ({ id, name, capacity })),
    events: safe,
  };
}
