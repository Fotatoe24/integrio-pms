"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bot, CalendarDays, Plus, Search, X } from "lucide-react";
import { Btn, EmptyState, ErrorBanner, LoadError, Notice, formatPeso, inputClass } from "@/components/addon-ui";
import { useConfirm, useToast } from "@/components/feedback";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { SkeletonList } from "@/components/ui/Skeleton";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import type { RoomChargesData } from "@/components/RoomCharges";
import { BOOKING_STATUSES, PLATFORMS, formatDay } from "@/lib/booking-rates";
import { clashPairs, findClashes } from "@/lib/booking-clashes";
import { cn } from "@/lib/utils";
import { BookingCard } from "./BookingCard";
import { BookingForm } from "./BookingForm";
import { paymentState, statusLabel, type Booking, type Property, type Receiver } from "./types";

const ALL = "ALL";

export default function BookingsPage() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [receivers, setReceivers] = useState<Receiver[]>([]);
  // Open restaurant tabs charged to each stay (POS add-on), by booking id.
  const [roomCharges, setRoomCharges] = useState<Record<string, RoomChargesData>>({});
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // undefined: closed; null: new booking; a booking: editing it.
  const [editing, setEditing] = useState<Booking | null | undefined>(undefined);
  const [filterStatus, setFilterStatus] = useState(ALL);
  const [filterProperty, setFilterProperty] = useState(ALL);
  const [filterPayment, setFilterPayment] = useState(ALL);
  const [filterPlatform, setFilterPlatform] = useState(ALL);
  const [filterSource, setFilterSource] = useState(ALL);
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyClashes, setOnlyClashes] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();

  async function loadData() {
    // Paint the last copy at once, then refresh it in the background.
    const cached = dashboardCached("bookings");
    if (cached) {
      setBookings(cached.bookings);
      setProperties(cached.properties);
      setReceivers(cached.receivers);
      setRoomCharges(cached.roomCharges ?? {});
      setLoading(false);
    }
    const data = await dashboardGet("bookings");
    if (data) {
      setBookings(data.bookings);
      setProperties(data.properties);
      setReceivers(data.receivers);
      setRoomCharges(data.roomCharges ?? {});
    }
    setLoadFailed(!data);
    setLoading(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once on mount
    loadData();
    // Pick up bookings made elsewhere (other staff, the bot, Airbnb sync):
    // refresh when the tab comes back into view, and every minute while open.
    const refresh = () => {
      if (document.visibilityState === "visible") loadData();
    };
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(timer);
    };
  }, []);

  async function handleDelete(b: Booking) {
    const paid = (b.Payment ?? []).some((p) => p.status === "PAID");
    const ok = await confirm({
      title: `Delete ${b.guestName}'s booking?`,
      body: paid
        ? "It has payments recorded against it. Deleting can't be undone; to keep the history, set it to Cancelled instead."
        : "This can't be undone. To keep a record, set it to Cancelled instead.",
      confirmLabel: `Delete ${b.guestName}'s booking`,
      danger: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/bookings?id=${encodeURIComponent(b.id)}`, { method: "DELETE" }).catch(() => null);
    const json = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      toast(json?.error || "Couldn't delete the booking.", { tone: "error" });
      return;
    }
    toast(`Deleted ${b.guestName}'s booking`);
    loadData();
  }

  async function updateStatus(b: Booking, status: string) {
    const open = roomCharges[b.id];
    if (
      status === "CHECKED_OUT" &&
      open?.count &&
      !(await confirm({
        title: "Check out with unpaid charges?",
        body: `${b.guestName} still has ${formatPeso(open.amount)} in unpaid restaurant charges. You can settle them from the booking card first.`,
        confirmLabel: "Check out anyway",
      }))
    ) {
      return;
    }
    if (
      status === "CANCELLED" &&
      !(await confirm({
        title: `Cancel ${b.guestName}'s booking?`,
        body: "The unit becomes free for these dates. Payments stay on record.",
        confirmLabel: "Cancel booking",
        cancelLabel: "Keep booking",
        danger: true,
      }))
    ) {
      return;
    }
    // Show the change at once; the reload below corrects it if it failed.
    setBookings((list) => list.map((x) => (x.id === b.id ? { ...x, status } : x)));
    const res = await fetch("/api/bookings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: b.id, status }),
    }).catch(() => null);
    if (!res?.ok) {
      const json = await res?.json().catch(() => ({}));
      toast(json?.error || "Couldn't change the status.", { tone: "error" });
    } else {
      toast(`${b.guestName}: ${statusLabel(status)}`);
    }
    loadData();
  }

  const botPending = bookings.filter((b) => b.source === "BOT" && b.status === "PENDING").length;
  // Upcoming bookings that overlap on the same unit (usually an Airbnb import
  // that landed on a direct booking before the calendars synced).
  const clashes = useMemo(() => findClashes(bookings), [bookings]);
  const pairs = useMemo(() => clashPairs(clashes, bookings), [clashes, bookings]);
  const showOnlyClashes = onlyClashes && clashes.size > 0;

  const filtered = bookings.filter((b) => {
    if (showOnlyClashes && !clashes.has(b.id)) return false;
    if (filterSource !== ALL && b.source !== filterSource) return false;
    if (filterStatus !== ALL && b.status !== filterStatus) return false;
    if (filterProperty !== ALL && b.propertyId !== filterProperty) return false;
    if (filterPayment !== ALL && paymentState(b) !== filterPayment) return false;
    if (filterPlatform !== ALL && b.platform !== filterPlatform) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = [b.guestName, b.contactNo ?? "", b.guestEmail ?? ""].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const pager = usePagination(
    filtered,
    [filterSource, filterStatus, filterProperty, filterPayment, filterPlatform, searchQuery, showOnlyClashes].join("|")
  );
  const filtering =
    filterProperty !== ALL ||
    filterPayment !== ALL ||
    filterPlatform !== ALL ||
    filterSource !== ALL ||
    filterStatus !== ALL ||
    showOnlyClashes ||
    !!searchQuery;

  function clearFilters() {
    setFilterProperty(ALL);
    setFilterPayment(ALL);
    setFilterPlatform(ALL);
    setFilterSource(ALL);
    setFilterStatus(ALL);
    setSearchQuery("");
    setOnlyClashes(false);
  }

  const selectClass = cn(inputClass, "h-11 py-0 sm:h-10");

  return (
    <div className="min-w-0">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Bookings</h1>
          <p className="text-sm text-[var(--brand-text-muted)]">
            {loading ? "Loading…" : `${filtered.length} booking${filtered.length !== 1 ? "s" : ""}`}
          </p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <Link
            href="/dashboard/calendar"
            className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--line-2)] bg-[var(--brand-surface)] px-4 text-sm font-semibold hover:border-[var(--brand-accent)] sm:h-10 sm:flex-none"
          >
            <CalendarDays size={16} aria-hidden /> Calendar
          </Link>
          <Btn
            variant="accent"
            onClick={() => setEditing(null)}
            disabled={properties.length === 0}
            className="h-11 flex-1 sm:h-10 sm:flex-none"
          >
            <Plus size={16} aria-hidden /> New booking
          </Btn>
        </div>
      </div>

      {loadFailed && <LoadError what="bookings" stale={bookings.length > 0} onRetry={loadData} />}

      {botPending > 0 && (
        <button
          type="button"
          onClick={() => {
            setFilterSource("BOT");
            setFilterStatus("PENDING");
          }}
          className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--amber)]/40 bg-[var(--amber)]/12 px-4 text-sm font-bold text-[var(--amber)]"
        >
          <Bot size={16} aria-hidden /> {botPending} new request{botPending !== 1 ? "s" : ""} from the booking bot — review
        </button>
      )}

      {/* Filters */}
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <div className="relative col-span-2 sm:min-w-60 sm:flex-1">
          <label htmlFor="booking-search" className="sr-only">
            Search bookings
          </label>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" aria-hidden />
          <input
            id="booking-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, phone or email"
            className={cn(inputClass, "h-11 py-0 pl-9 sm:h-10")}
          />
        </div>
        <FilterSelect label="Unit" value={filterProperty} onChange={setFilterProperty} className={selectClass}>
          <option value={ALL}>All units</option>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label="Payment" value={filterPayment} onChange={setFilterPayment} className={selectClass}>
          <option value={ALL}>All payments</option>
          <option value="FULLY_PAID">Fully paid</option>
          <option value="PARTIAL">Partly paid</option>
          <option value="UNPAID">Unpaid</option>
        </FilterSelect>
        <FilterSelect label="Platform" value={filterPlatform} onChange={setFilterPlatform} className={selectClass}>
          <option value={ALL}>All platforms</option>
          {PLATFORMS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </FilterSelect>
        <FilterSelect label="Source" value={filterSource} onChange={setFilterSource} className={selectClass}>
          <option value={ALL}>All sources</option>
          <option value="BOT">Booking bot</option>
          <option value="DIRECT">Direct</option>
          <option value="AIRBNB">Airbnb sync</option>
          <option value="MANUAL">Manual</option>
        </FilterSelect>
        {filtering && (
          <Btn onClick={clearFilters} className="col-span-2 h-11 sm:col-span-1 sm:h-10">
            <X size={14} aria-hidden /> Clear filters
          </Btn>
        )}
      </div>

      {/* Status tabs: scroll sideways on a phone instead of wrapping into a wall. */}
      <div role="group" aria-label="Filter by status" className="-mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1">
        {[ALL, ...BOOKING_STATUSES].map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={filterStatus === s}
            onClick={() => setFilterStatus(s)}
            className={cn(
              "h-11 shrink-0 rounded-full border px-4 text-sm font-semibold sm:h-9",
              filterStatus === s
                ? "border-transparent bg-[var(--brand-primary)] text-white"
                : "border-[var(--line-2)] bg-[var(--brand-surface)] text-[var(--brand-text-muted)] hover:border-[var(--brand-accent)]"
            )}
          >
            {s === ALL ? "All" : statusLabel(s)}
          </button>
        ))}
      </div>

      {!loading && pairs.length > 0 && (
        <Notice tone="bad">
          <p className="font-bold">
            {pairs.length === 1 ? "Two bookings overlap on the same unit." : `${pairs.length} pairs of bookings overlap on the same unit.`}
          </p>
          <ul className="mt-1 list-disc pl-5">
            {pairs.slice(0, 3).map(([a, b]) => (
              <li key={`${a.id}|${b.id}`}>
                {a.guestName} and {b.guestName} · {a.Property?.name ?? "Unit"} · {formatDay(b.checkIn)}
              </li>
            ))}
            {pairs.length > 3 && <li>and {pairs.length - 3} more</li>}
          </ul>
          <p className="mt-1">This usually means an Airbnb booking synced in after a direct one. Move or cancel one of each pair.</p>
          <Btn onClick={() => setOnlyClashes((v) => !v)} aria-pressed={showOnlyClashes} className="mt-2 h-11 sm:h-9">
            {showOnlyClashes ? "Show all bookings" : "Show only these"}
          </Btn>
        </Notice>
      )}

      {!loading && !loadFailed && properties.length === 0 && (
        <ErrorBanner message="Add a unit before taking bookings. Go to Units in the menu." />
      )}

      {loading ? (
        <SkeletonList rows={5} label="Loading bookings" />
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)]">
          {bookings.length === 0 && !loadFailed ? (
            <EmptyState icon={<CalendarDays size={20} />} title="No bookings yet">
              <p>New bookings, bot requests and Airbnb stays show up here.</p>
              {properties.length > 0 && (
                <Btn variant="accent" onClick={() => setEditing(null)} className="mt-3 h-11 sm:h-10">
                  <Plus size={16} aria-hidden /> New booking
                </Btn>
              )}
            </EmptyState>
          ) : (
            <EmptyState icon={<Search size={20} />} title="No bookings match">
              <p>Try another search, or clear the filters.</p>
              {filtering && (
                <Btn onClick={clearFilters} className="mt-3 h-11 sm:h-10">
                  Clear filters
                </Btn>
              )}
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {pager.pageItems.map((b) => (
            <BookingCard
              key={b.id}
              booking={b}
              charges={roomCharges[b.id]}
              receivers={receivers}
              onEdit={() => setEditing(b)}
              onDelete={() => handleDelete(b)}
              onStatus={(s) => updateStatus(b, s)}
              onChargesSettled={loadData}
              clashWith={clashes.get(b.id)}
            />
          ))}
        </div>
      )}
      {!loading && <Pagination pager={pager} noun="bookings" />}

      {editing !== undefined && (
        <BookingForm
          booking={editing}
          properties={properties}
          receivers={receivers}
          bookings={bookings}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            loadData();
          }}
        />
      )}
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  className,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="min-w-0 sm:w-auto">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={className}>
        {children}
      </select>
    </label>
  );
}
