// Commissions, managed by the platform admin: each account's rate per
// booking, what every person earned in a month, and which are paid.
//
// Bookings record who handled them in `bookedBy`, which the bookings form
// fills with the person's name (older rows may hold a user id), so people
// are matched by id first and then by name.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { logAdminAction, requireApiRole } from "@/lib/server-session";
import { isAccountOwner } from "../shared";

const DEFAULT_RATE = 100;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

type Row = Record<string, unknown>;

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

interface CommissionEntry {
  person: string; // stable key: "user:<id>" or "name:<normalised name>"
  name: string;
  role: string | null;
  onTeam: boolean;
  bookings: number;
  collected: number;
  commission: number;
  paid: { amount: number; paidAt: string; paidBy: string | null } | null;
}

async function computeMonth(month: string, onlyOwnerId?: string) {
  const { start, end } = monthRange(month);
  const [usersRes, propsRes, bookingsRes, payoutsRes] = await Promise.all([
    supabaseAdmin.from("User").select("*"),
    supabaseAdmin.from("Property").select("id, owner_id"),
    supabaseAdmin
      .from("Booking")
      .select("id, propertyId, bookedBy, status, checkIn, Payment(amount, status, type)")
      .gte("checkIn", start)
      .lt("checkIn", end),
    supabaseAdmin.from("CommissionPayout").select("*").eq("month", month),
  ]);
  if (usersRes.error) throw new Error(usersRes.error.message);

  const users = (usersRes.data ?? []) as Row[];
  const owners = users.filter((u) =>
    isAccountOwner({ id: u.id as string, role: u.role as string, owner_id: (u.owner_id as string) ?? null })
  );
  const propOwner = new Map((propsRes.data ?? []).map((p) => [p.id as string, p.owner_id as string]));
  const payouts = payoutsRes.error ? [] : ((payoutsRes.data ?? []) as Row[]);
  const bookings = (bookingsRes.data ?? []) as Row[];

  const accounts = owners
    .filter((o) => !onlyOwnerId || o.id === onlyOwnerId)
    .map((owner) => {
      const ownerId = owner.id as string;
      const rateRaw = Number(owner.commission_rate);
      const rate = owner.commission_rate == null || Number.isNaN(rateRaw) ? DEFAULT_RATE : rateRaw;
      const team = users.filter((u) => u.id === ownerId || u.owner_id === ownerId);
      const byId = new Map(team.map((u) => [u.id as string, u]));
      const byName = new Map(team.map((u) => [norm(u.name), u]));

      const entries = new Map<string, CommissionEntry>();
      let unattributed = 0;
      for (const b of bookings) {
        if (propOwner.get(b.propertyId as string) !== ownerId) continue;
        if (b.status === "CANCELLED") continue;
        const raw = String(b.bookedBy ?? "").trim();
        if (!raw) {
          unattributed++;
          continue;
        }
        const member = byId.get(raw) ?? byName.get(norm(raw));
        const key = member ? `user:${member.id}` : `name:${norm(raw)}`;
        const entry =
          entries.get(key) ??
          ({
            person: key,
            name: member ? (member.name as string) : raw,
            role: member ? (member.role as string) : null,
            onTeam: !!member,
            bookings: 0,
            collected: 0,
            commission: 0,
            paid: null,
          } as CommissionEntry);
        entry.bookings++;
        entry.collected += ((b.Payment as Row[] | null) ?? [])
          .filter((p) => p.status === "PAID" && p.type !== "REFUND")
          .reduce((s, p) => s + Number(p.amount || 0), 0);
        entries.set(key, entry);
      }

      const list = [...entries.values()].map((e) => {
        const payout = payouts.find((p) => p.owner_id === ownerId && p.person === e.person);
        return {
          ...e,
          commission: e.bookings * rate,
          paid: payout
            ? { amount: Number(payout.amount), paidAt: payout.paid_at as string, paidBy: (payout.paid_by as string) ?? null }
            : null,
        };
      });
      list.sort((a, b) => b.commission - a.commission || a.name.localeCompare(b.name));

      const commission = list.reduce((s, e) => s + e.commission, 0);
      const paid = list.reduce((s, e) => s + (e.paid?.amount ?? 0), 0);
      return {
        id: ownerId,
        name: (owner.name as string) ?? "",
        email: (owner.email as string) ?? "",
        status: (owner.status as string) ?? "active",
        rate,
        entries: list,
        unattributed,
        totals: {
          bookings: list.reduce((s, e) => s + e.bookings, 0),
          commission,
          paid,
          outstanding: list.filter((e) => !e.paid).reduce((s, e) => s + e.commission, 0),
        },
      };
    })
    .sort((a, b) => b.totals.commission - a.totals.commission || a.name.localeCompare(b.name));

  return {
    month,
    accounts,
    setup: {
      // Missing until db/migrations/20261220_commissions.sql is run.
      rates: owners.length === 0 || owners.some((o) => "commission_rate" in o),
      payouts: !payoutsRes.error,
    },
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const month = req.nextUrl.searchParams.get("month") ?? currentMonth();
  if (!MONTH_RE.test(month)) {
    return NextResponse.json({ error: "Month must look like 2026-12." }, { status: 400 });
  }
  try {
    return NextResponse.json(await computeMonth(month));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not load commissions" }, { status: 500 });
  }
}

const MIGRATION_HINT = "Run db/migrations/20261220_commissions.sql in Supabase first.";

export async function PATCH(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const body = (await req.json().catch(() => ({}))) as Row;
  const ownerId = String(body.ownerId ?? "");
  const { data: owner } = await supabaseAdmin
    .from("User")
    .select("id, name, role, owner_id")
    .eq("id", ownerId)
    .maybeSingle();
  if (!owner || !isAccountOwner(owner)) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }
  const target = { id: owner.id as string, name: owner.name as string };

  if (body.action === "set_rate") {
    const rate = Number(body.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100000) {
      return NextResponse.json({ error: "Enter a rate between ₱0 and ₱100,000." }, { status: 400 });
    }
    const rounded = Math.round(rate * 100) / 100;
    const { error } = await supabaseAdmin.from("User").update({ commission_rate: rounded }).eq("id", ownerId);
    if (error) return NextResponse.json({ error: MIGRATION_HINT }, { status: 400 });
    await logAdminAction(auth.session, "commission_rate", target, { rate: rounded });
    return NextResponse.json({ ok: true, rate: rounded });
  }

  const month = String(body.month ?? "");
  const person = String(body.person ?? "");
  if (!MONTH_RE.test(month) || !person) {
    return NextResponse.json({ error: "Missing month or person." }, { status: 400 });
  }

  if (body.action === "mark_paid") {
    // Work the amount out here rather than trusting the browser.
    const { accounts } = await computeMonth(month, ownerId);
    const entry = accounts[0]?.entries.find((e) => e.person === person);
    if (!entry) return NextResponse.json({ error: "Nothing to pay for that person this month." }, { status: 404 });
    const { error } = await supabaseAdmin.from("CommissionPayout").upsert(
      {
        owner_id: ownerId,
        month,
        person,
        person_name: entry.name,
        bookings: entry.bookings,
        amount: entry.commission,
        paid_at: new Date().toISOString(),
        paid_by: auth.session.name,
      },
      { onConflict: "owner_id,month,person" }
    );
    if (error) return NextResponse.json({ error: MIGRATION_HINT }, { status: 400 });
    await logAdminAction(auth.session, "commission_paid", target, { month, person: entry.name, amount: entry.commission });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "unmark_paid") {
    const { error } = await supabaseAdmin
      .from("CommissionPayout")
      .delete()
      .eq("owner_id", ownerId)
      .eq("month", month)
      .eq("person", person);
    if (error) return NextResponse.json({ error: MIGRATION_HINT }, { status: 400 });
    await logAdminAction(auth.session, "commission_unpaid", target, { month, person });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
