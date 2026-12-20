"use client";

import { useEffect, useState } from "react";
import { Search, Users } from "lucide-react";
import { Card, EmptyState, LoadError, PageHeader, Pill, Stat, inputClass } from "@/components/addon-ui";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import type { DashboardResult } from "@/lib/dashboard-queries";
import { addDays, formatDay, manilaInstant, manilaToday } from "@/lib/booking-rates";
import { SkeletonTable } from "@/components/ui/Skeleton";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import { cn } from "@/lib/utils";

type GuestBookings = NonNullable<DashboardResult<"guests">["bookings"]>;

interface GuestStat {
  guestName: string;
  guestEmail: string | null;
  totalBookings: number;
  totalNights: number;
  lastStay: string;
  properties: string[];
}

interface Counts {
  today: number;
  week: number;
  month: number;
}

/** Guests (head count) whose stays overlap today, the next 7 days and the next 30 days, in Manila time. */
function countGuests(data: GuestBookings): Counts {
  const today = manilaToday();
  const start = Date.parse(manilaInstant(today, null));
  const end = (days: number) => Date.parse(manilaInstant(addDays(today, days), null));
  const windows = { today: end(1), week: end(7), month: end(30) };
  const counts: Counts = { today: 0, week: 0, month: 0 };
  for (const b of data) {
    const from = Date.parse(b.checkIn);
    const to = Date.parse(b.checkOut);
    if (!(to > start)) continue;
    for (const k of Object.keys(windows) as (keyof Counts)[]) {
      if (from < windows[k]) counts[k] += Number(b.guestCount) || 0;
    }
  }
  return counts;
}

function groupGuests(data: GuestBookings): GuestStat[] {
  const map: Record<string, GuestStat> = {};
  for (const b of data) {
    const key = b.guestName.trim().toLowerCase();
    const nights = Math.max(0, Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86_400_000));
    const unit = (b.Property as { name?: string } | null)?.name || "Unknown unit";
    const g = (map[key] ??= {
      guestName: b.guestName,
      guestEmail: b.guestEmail,
      totalBookings: 0,
      totalNights: 0,
      lastStay: b.checkIn,
      properties: [],
    });
    g.totalBookings++;
    g.totalNights += nights;
    if (!g.guestEmail && b.guestEmail) g.guestEmail = b.guestEmail;
    if (!g.properties.includes(unit)) g.properties.push(unit);
    if (Date.parse(b.checkIn) > Date.parse(g.lastStay)) g.lastStay = b.checkIn;
  }
  return Object.values(map).sort((a, b) => b.totalBookings - a.totalBookings);
}

export default function GuestsPage() {
  const [guests, setGuests] = useState<GuestStat[]>([]);
  const [counts, setCounts] = useState<Counts>({ today: 0, week: 0, month: 0 });
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    loadGuests();
  }, []);

  async function loadGuests() {
    // Paint the last copy at once, then refresh it in the background.
    const cached = dashboardCached("guests")?.bookings;
    if (cached) applyBookings(cached);
    const data = (await dashboardGet("guests"))?.bookings;
    setLoadFailed(!data);
    if (data) applyBookings(data);
    setLoading(false);
  }

  function applyBookings(data: GuestBookings) {
    setCounts(countGuests(data));
    setGuests(groupGuests(data));
    setLoading(false);
  }

  const q = search.trim().toLowerCase();
  const filtered = guests.filter(
    (g) => g.guestName.toLowerCase().includes(q) || (g.guestEmail || "").toLowerCase().includes(q)
  );
  const pager = usePagination(filtered, search);

  return (
    <div>
      {loadFailed && <LoadError what="guests" stale={guests.length > 0} onRetry={loadGuests} />}
      <PageHeader title="Guests" subtitle="Who stays with you, how often and for how long" />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Staying today" value={counts.today} note="Guests in house" />
        <Stat label="Next 7 days" value={counts.week} tone="var(--brand-text)" note="Including today" />
        <Stat label="Next 30 days" value={counts.month} tone="var(--ok-ink)" note="Including today" />
        <Stat label="Unique guests" value={guests.length} tone="var(--muted-ink)" note="All time" />
      </div>

      <label className="relative mb-4 block max-w-md">
        <span className="sr-only">Search guests</span>
        <Search
          size={16}
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]"
        />
        <input
          type="search"
          placeholder="Search by name or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={cn(inputClass, "pl-9")}
        />
      </label>

      {loading ? (
        <SkeletonTable rows={6} cols={6} label="Loading guests" />
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState icon={<Users size={20} />} title={guests.length ? "No guests match" : "No guests yet"}>
            {guests.length ? "Try another name or email." : "Guests appear here once bookings are added."}
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {/* Phones: one card per guest. */}
          <ul className="divide-y divide-[var(--brand-border)] md:hidden">
            {pager.pageItems.map((g) => (
              <li key={g.guestName} className="flex gap-3 p-4">
                <Avatar name={g.guestName} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate font-semibold">{g.guestName}</p>
                    <Pill tone="blue">
                      {g.totalBookings} {g.totalBookings === 1 ? "booking" : "bookings"}
                    </Pill>
                  </div>
                  {g.guestEmail && <p className="truncate text-sm text-[var(--brand-text-muted)]">{g.guestEmail}</p>}
                  <p className="mt-1 text-sm text-[var(--brand-text-muted)]">
                    {g.totalNights} {g.totalNights === 1 ? "night" : "nights"} · last stay{" "}
                    {formatDay(g.lastStay, { year: true, weekday: false })}
                  </p>
                  <p className="truncate text-xs text-[var(--brand-text-muted)]">{g.properties.join(", ")}</p>
                </div>
              </li>
            ))}
          </ul>

          {/* Wider screens: a table. */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--brand-border)] bg-[var(--bg-2)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                  <th scope="col" className="px-5 py-3">Guest</th>
                  <th scope="col" className="px-5 py-3">Email</th>
                  <th scope="col" className="px-5 py-3 text-right">Bookings</th>
                  <th scope="col" className="px-5 py-3 text-right">Nights</th>
                  <th scope="col" className="px-5 py-3">Units</th>
                  <th scope="col" className="px-5 py-3">Last stay</th>
                </tr>
              </thead>
              <tbody>
                {pager.pageItems.map((g) => (
                  <tr key={g.guestName} className="border-b border-[var(--brand-border)] last:border-0 hover:bg-[var(--bg-2)]/60">
                    <th scope="row" className="px-5 py-3 text-left font-semibold">
                      <span className="flex items-center gap-2.5">
                        <Avatar name={g.guestName} />
                        {g.guestName}
                      </span>
                    </th>
                    <td className="px-5 py-3 text-[var(--brand-text-muted)]">{g.guestEmail || "—"}</td>
                    <td className="px-5 py-3 text-right">
                      <Pill tone="blue">{g.totalBookings}</Pill>
                    </td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums">{g.totalNights}</td>
                    <td className="px-5 py-3 text-[var(--brand-text-muted)]">{g.properties.join(", ")}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-[var(--brand-text-muted)]">
                      {formatDay(g.lastStay, { year: true, weekday: false })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {!loading && <Pagination pager={pager} noun="guests" />}
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="grid size-9 shrink-0 place-items-center rounded-xl text-sm font-bold text-white"
      style={{ background: "var(--brand-gradient)" }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
