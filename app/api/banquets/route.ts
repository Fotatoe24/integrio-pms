// Banquet events. Owners, bookers and staff (ROUTE_ROLES); the account must
// have Banquets on.
//
// GET    ?scope=upcoming|past|all&venueId=&status= → { venues, events, receivers, stats }
// POST   { venueId, clientName, contactNo?, eventType?, eventDate, startTime, endTime,
//          pax?, packageDetails?, totalFee, status?, notes? } → { event, warning? }
// PATCH  { id, ...same fields } → { event, warning? }
// DELETE ?id= → { ok }   (owners only; payments go with it)
//
// Double booking: a CONFIRMED or COMPLETED event can't overlap another
// CONFIRMED/COMPLETED event at the same venue on the same date (409). An
// INQUIRY that overlaps is saved with a warning.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { manilaDateString } from "@/lib/manila-time";
import { notFound, requireFeature } from "@/lib/server-session";
import { badRequest, dbError, isDate, isTime, money, ownersOnly, receiversFor, text } from "@/lib/addon-server";

export const dynamic = "force-dynamic";

const STATUSES = ["INQUIRY", "CONFIRMED", "COMPLETED", "CANCELLED"] as const;
const EVENT_TYPES = ["Birthday", "Wedding", "Debut", "Christening", "Corporate", "Reunion", "Other"];
const BLOCKING = ["CONFIRMED", "COMPLETED"];

interface EventRow {
  id: string;
  venue_id: string;
  client_name: string;
  event_date: string;
  start_time: string;
  end_time: string;
  pax: number | null;
  total_fee: number;
  status: string;
  [key: string]: unknown;
}
interface PaymentRow {
  id: string;
  event_id: string;
  kind: string;
  amount: number;
  [key: string]: unknown;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** paid = deposits + payments − refunds; balance = fee − paid. */
function totals(fee: number, payments: PaymentRow[]) {
  const paid = round2(
    payments.reduce((t, p) => t + (p.kind === "REFUND" ? -1 : 1) * Number(p.amount || 0), 0)
  );
  return { paid, balance: round2(Number(fee || 0) - paid) };
}

async function paymentsFor(eventIds: string[]) {
  if (eventIds.length === 0) return { data: [] as PaymentRow[], error: null };
  const { data, error } = await supabaseAdmin
    .from("BanquetPayment")
    .select("*")
    .in("event_id", eventIds)
    .order("paid_on")
    .order("createdAt");
  return { data: (data ?? []) as PaymentRow[], error };
}

/** Events with their payments, paid and balance. */
async function withPayments(events: EventRow[]) {
  const { data, error } = await paymentsFor(events.map((e) => e.id));
  if (error) return { error };
  return {
    events: events.map((e) => {
      const mine = data.filter((p) => p.event_id === e.id);
      return { ...e, payments: mine, ...totals(e.total_fee, mine) };
    }),
  };
}

function monthRange(today: string) {
  const [y, m] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

/* ── GET ───────────────────────────────────────────────────────── */

export async function GET(req: NextRequest) {
  const auth = await requireFeature(req, "banquet");
  if (auth.error) return auth.error;
  const ownerId = auth.account.ownerId;
  const params = req.nextUrl.searchParams;
  const today = manilaDateString();
  const scope = params.get("scope") === "past" ? "past" : params.get("scope") === "all" ? "all" : "upcoming";

  let query = supabaseAdmin.from("BanquetEvent").select("*").eq("owner_id", ownerId);
  if (scope === "upcoming") query = query.gte("event_date", today);
  if (scope === "past") query = query.lt("event_date", today);
  const venueId = params.get("venueId");
  if (venueId) query = query.eq("venue_id", venueId);
  const status = params.get("status");
  if (status && (STATUSES as readonly string[]).includes(status)) query = query.eq("status", status);
  const ascending = scope === "upcoming";
  query = query.order("event_date", { ascending }).order("start_time", { ascending });

  const month = monthRange(today);
  const [venues, events, receivers, monthEvents, upcomingConfirmed, confirmed] = await Promise.all([
    supabaseAdmin
      .from("BanquetVenue")
      .select("id, name, capacity, base_rate, notes, is_active, createdAt")
      .eq("owner_id", ownerId)
      .order("name"),
    query,
    receiversFor(ownerId),
    supabaseAdmin
      .from("BanquetEvent")
      .select("total_fee, status")
      .eq("owner_id", ownerId)
      .neq("status", "CANCELLED")
      .gte("event_date", month.from)
      .lte("event_date", month.to),
    supabaseAdmin
      .from("BanquetEvent")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("status", "CONFIRMED")
      .gte("event_date", today),
    supabaseAdmin.from("BanquetEvent").select("id, total_fee").eq("owner_id", ownerId).eq("status", "CONFIRMED"),
  ]);
  for (const r of [venues, events, monthEvents, upcomingConfirmed, confirmed]) {
    if (r.error) {
      // A malformed venue filter just matches nothing.
      if ((r.error as { code?: string }).code === "22P02") continue;
      return dbError(r.error);
    }
  }

  const full = await withPayments((events.data ?? []) as EventRow[]);
  if (full.error) return dbError(full.error);

  // Balances still owed on confirmed events.
  const confirmedRows = (confirmed.data ?? []) as { id: string; total_fee: number }[];
  const confirmedPays = await paymentsFor(confirmedRows.map((e) => e.id));
  if (confirmedPays.error) return dbError(confirmedPays.error);
  let dueAmount = 0;
  let dueCount = 0;
  for (const e of confirmedRows) {
    const { balance } = totals(e.total_fee, confirmedPays.data.filter((p) => p.event_id === e.id));
    if (balance > 0) {
      dueAmount += balance;
      dueCount++;
    }
  }

  const monthRows = monthEvents.data ?? [];
  return NextResponse.json({
    today,
    venues: venues.data ?? [],
    events: full.events,
    receivers,
    stats: {
      upcomingConfirmed: upcomingConfirmed.count ?? 0,
      eventsThisMonth: monthRows.length,
      revenueThisMonth: round2(
        monthRows.filter((e) => BLOCKING.includes(e.status)).reduce((t, e) => t + Number(e.total_fee || 0), 0)
      ),
      balancesDue: { amount: round2(dueAmount), count: dueCount },
    },
  });
}

/* ── Create / update helpers ───────────────────────────────────── */

type EventFields = {
  venue_id: string;
  client_name: string;
  contact_no: string | null;
  event_type: string | null;
  event_date: string;
  start_time: string;
  end_time: string;
  pax: number | null;
  package_details: string | null;
  total_fee: number;
  status: string;
  notes: string | null;
};

/** Merges request fields over `base` (for updates) and validates the result. */
function readEvent(body: Record<string, unknown>, base: Partial<EventFields>): EventFields | string {
  const has = (k: string) => body[k] !== undefined;
  const venueId = has("venueId") ? body.venueId : base.venue_id;
  const clientName = has("clientName") ? text(body.clientName, 100) : base.client_name;
  const eventDate = has("eventDate") ? body.eventDate : base.event_date;
  const startTime = has("startTime") ? body.startTime : base.start_time;
  const endTime = has("endTime") ? body.endTime : base.end_time;
  const status = has("status") ? body.status : base.status ?? "INQUIRY";

  if (typeof venueId !== "string" || !venueId) return "Choose a venue.";
  if (!clientName) return "Client name is required.";
  if (!isDate(eventDate)) return "Choose the event date.";
  if (!isTime(startTime) || !isTime(endTime)) return "Start and end times must look like 14:00.";
  if (endTime <= startTime) return "The event must end after it starts (overnight events aren't supported yet).";
  if (!(STATUSES as readonly string[]).includes(status as string)) return "Unknown status.";

  let eventType = base.event_type ?? null;
  if (has("eventType")) {
    eventType = text(body.eventType, 40);
    if (eventType && !EVENT_TYPES.includes(eventType)) return "Unknown event type.";
  }

  let pax = base.pax ?? null;
  if (has("pax")) {
    if (body.pax === null || body.pax === "") pax = null;
    else {
      const n = Number(body.pax);
      if (!Number.isInteger(n) || n < 1 || n > 100000) return "Pax must be a whole number of guests.";
      pax = n;
    }
  }

  let totalFee = base.total_fee ?? 0;
  if (has("totalFee")) {
    const fee = money(body.totalFee === "" ? 0 : body.totalFee);
    if (fee === null) return "Total fee must be 0 or more.";
    totalFee = fee;
  }

  return {
    venue_id: venueId,
    client_name: clientName,
    contact_no: has("contactNo") ? text(body.contactNo, 40) : base.contact_no ?? null,
    event_type: eventType,
    event_date: eventDate,
    start_time: startTime,
    end_time: endTime,
    pax,
    package_details: has("packageDetails") ? text(body.packageDetails, 2000) : base.package_details ?? null,
    total_fee: totalFee,
    status: status as string,
    notes: has("notes") ? text(body.notes, 1000) : base.notes ?? null,
  };
}

/**
 * Checks the venue belongs to the account (and is active when `needActive`),
 * then the double-booking rule. Returns a response to send on failure, or
 * any warnings to pass back.
 */
async function checkSchedule(
  ownerId: string,
  ev: EventFields,
  selfId: string | null,
  needActive: boolean
): Promise<{ response: NextResponse } | { warnings: string[] }> {
  const { data: venue, error } = await supabaseAdmin
    .from("BanquetVenue")
    .select("id, name, capacity, is_active")
    .eq("id", ev.venue_id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error && (error as { code?: string }).code !== "22P02") return { response: dbError(error) };
  if (!venue) return { response: badRequest("That venue isn't in this account.") };
  if (needActive && !venue.is_active) return { response: badRequest("That venue is inactive. Pick another venue.") };

  const warnings: string[] = [];
  if (ev.pax && venue.capacity && ev.pax > venue.capacity) {
    warnings.push(`${ev.pax} pax is more than ${venue.name}'s capacity of ${venue.capacity}.`);
  }
  if (ev.status === "CANCELLED") return { warnings };

  let others = supabaseAdmin
    .from("BanquetEvent")
    .select("id, client_name, start_time, end_time")
    .eq("owner_id", ownerId)
    .eq("venue_id", ev.venue_id)
    .eq("event_date", ev.event_date)
    .in("status", BLOCKING);
  if (selfId) others = others.neq("id", selfId);
  const { data: same, error: sameError } = await others;
  if (sameError) return { response: dbError(sameError) };

  const clash = (same ?? []).find((o) => ev.start_time < o.end_time && o.start_time < ev.end_time);
  if (clash) {
    const msg = `${venue.name} is already booked for ${clash.client_name} from ${clash.start_time} to ${clash.end_time}.`;
    if (BLOCKING.includes(ev.status)) return { response: NextResponse.json({ error: msg }, { status: 409 }) };
    warnings.push(`${msg} This inquiry is saved, but it can't be confirmed for that time.`);
  }
  return { warnings };
}

async function respondWithEvent(row: EventRow, warnings: string[], status = 200) {
  const full = await withPayments([row]);
  if (full.error) return dbError(full.error);
  return NextResponse.json(
    { event: full.events![0], ...(warnings.length ? { warning: warnings.join(" ") } : {}) },
    { status }
  );
}

/* ── POST / PATCH / DELETE ─────────────────────────────────────── */

export async function POST(req: NextRequest) {
  const auth = await requireFeature(req, "banquet");
  if (auth.error) return auth.error;
  const { ownerId, userId, name } = auth.account;

  const body = await req.json().catch(() => ({}));
  // A missing fee is filled from the venue's base rate below.
  const ev = readEvent({ totalFee: 0, ...body }, {});
  if (typeof ev === "string") return badRequest(ev);
  if (body.totalFee === undefined || body.totalFee === "") {
    const { data: venue } = await supabaseAdmin
      .from("BanquetVenue")
      .select("base_rate")
      .eq("id", ev.venue_id)
      .eq("owner_id", ownerId)
      .maybeSingle();
    ev.total_fee = Number(venue?.base_rate ?? 0);
  }

  const check = await checkSchedule(ownerId, ev, null, true);
  if ("response" in check) return check.response;

  const { data, error } = await supabaseAdmin
    .from("BanquetEvent")
    .insert({ ...ev, owner_id: ownerId, created_by: userId, created_by_name: name })
    .select("*")
    .single();
  if (error) return dbError(error);
  return respondWithEvent(data as EventRow, check.warnings, 201);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireFeature(req, "banquet");
  if (auth.error) return auth.error;
  const ownerId = auth.account.ownerId;

  const body = await req.json().catch(() => ({}));
  if (typeof body.id !== "string") return badRequest("Missing event id.");
  const { data: existing, error: loadError } = await supabaseAdmin
    .from("BanquetEvent")
    .select("*")
    .eq("id", body.id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (loadError && (loadError as { code?: string }).code !== "22P02") return dbError(loadError);
  if (!existing) return notFound("Event not found");

  const ev = readEvent(body, existing as EventFields);
  if (typeof ev === "string") return badRequest(ev);

  // Keeping an event at a venue that was since deactivated is fine; moving to one isn't.
  const check = await checkSchedule(ownerId, ev, existing.id, ev.venue_id !== existing.venue_id);
  if ("response" in check) return check.response;

  const { data, error } = await supabaseAdmin
    .from("BanquetEvent")
    .update(ev)
    .eq("id", existing.id)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) return dbError(error);
  return respondWithEvent(data as EventRow, check.warnings);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireFeature(req, "banquet");
  if (auth.error) return auth.error;
  const denied = ownersOnly(auth.account.role);
  if (denied) return denied;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return badRequest("Missing event id.");
  const { data, error } = await supabaseAdmin
    .from("BanquetEvent")
    .delete()
    .eq("id", id)
    .eq("owner_id", auth.account.ownerId)
    .select("id");
  if (error) return dbError(error);
  if (!data?.length) return notFound("Event not found");
  return NextResponse.json({ ok: true });
}
