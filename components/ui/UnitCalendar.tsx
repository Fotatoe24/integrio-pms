"use client";

// Availability calendar shared by /dashboard/calendar and /owner/calendar.
// One row per unit, one column per day; each booking is a card that spans
// its nights, stacked into lanes when stays overlap. Read-only: bookings are
// added and edited on the Bookings page.
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, Filter, Search, X } from "lucide-react";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { SkeletonChart } from "@/components/ui/Skeleton";
import { findClashes } from "@/lib/booking-clashes";

/* ── Types ─────────────────────────────────────────────────────── */

interface Unit {
  id: string;
  name: string;
}

interface Booking {
  id: string;
  propertyId: string;
  guestName: string;
  guestCount?: number | null;
  checkIn: string;
  checkOut: string;
  stayType: string | null;
  status: string;
  platform?: string | null;
  source?: string | null;
  totalFee?: number | null;
  Payment?: { amount: number | null; status: string }[] | null;
}

interface Cleaning {
  propertyId: string;
  last_cleaned_at: string | null;
}

/* ── Stay types, platforms, payment ────────────────────────────── */

type Stay = "long" | "night" | "day" | "flex";

const STAYS: Record<Stay, { label: string; icon: string; color: string }> = {
  long: { label: "Long stay", icon: "🛏️", color: "var(--blue)" },
  night: { label: "Night stay", icon: "🌙", color: "var(--violet)" },
  day: { label: "Short stay – Day", icon: "☀️", color: "var(--teal)" },
  flex: { label: "Flexible stay", icon: "⏱️", color: "var(--green)" },
};
const STAY_ORDER: Stay[] = ["long", "night", "day", "flex"];

function stayOf(stayType: string | null): Stay {
  const s = (stayType ?? "").toLowerCase();
  if (s.startsWith("night")) return "night";
  if (s.startsWith("day (short)") || s === "day") return "day";
  if (s.startsWith("day (long)") || s.includes("overnight") || s.includes("long")) return "long";
  return "flex";
}

const PLATFORM_ICONS: Record<string, string> = {
  airbnb: "🏡",
  facebook: "📘",
  tiktok: "🎵",
  direct: "🔗",
  "walk-in": "🚶",
};
const platformIcon = (p?: string | null) => (p ? PLATFORM_ICONS[p.toLowerCase()] ?? "📲" : "");
const isAirbnb = (p?: string | null) => p?.toLowerCase() === "airbnb";

function paidAmount(b: Booking) {
  return (b.Payment ?? [])
    .filter((p) => p.status === "PAID" || p.status === "COMPLETED")
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
}
function balanceOf(b: Booking) {
  return Math.max(0, Number(b.totalFee || 0) - paidAmount(b));
}

/* ── Dates ─────────────────────────────────────────────────────── */

const DAY_MS = 86_400_000;

// Postgres can send "2026-07-18 13:00:00+00"; make it strict ISO first.
function parseTs(raw: string): number {
  let s = raw.trim();
  if (s.includes(" ") && !s.includes("T")) s = s.replace(" ", "T");
  s = s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2").replace(/([+-]\d{2})$/, "$1:00");
  const t = new Date(s).getTime();
  return Number.isNaN(t) ? new Date(raw).getTime() : t;
}
function dayStart(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function addDays(ts: number, n: number) {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}
const fmtDay = (ts: number) => new Date(ts).toLocaleDateString("en-PH", { month: "short", day: "numeric" });
const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
const peso = (n: number) => "₱" + Math.round(n).toLocaleString("en-PH");

function parseMonth(param: string | null) {
  const m = param?.match(/^(\d{4})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, 1).getTime();
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}
/** Sunday of the week holding YYYY-MM-DD (or today). */
function parseWeek(param: string | null) {
  const m = param?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d.getTime();
}
const dateParam = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const monthParam = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/* ── Layout items ──────────────────────────────────────────────── */

interface Stayed {
  booking: Booking;
  stay: Stay;
  start: number;
  end: number;
  nights: number;
}

type Item =
  | { kind: "stay"; key: string; from: number; to: number; s: Stayed; clippedL: boolean; clippedR: boolean }
  | { kind: "clean"; key: string; from: number; to: number; cleaned: boolean; s: Stayed };

/** Puts each item in the first lane where it doesn't overlap another. */
function packLanes<T extends { from: number; to: number }>(items: T[]) {
  const lanes: T[][] = [];
  for (const it of [...items].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const lane = lanes.find((l) => l.every((o) => o.to < it.from || o.from > it.to));
    if (lane) lane.push(it);
    else lanes.push([it]);
  }
  return lanes;
}

/* ── Banquet events (Banquets add-on) ──────────────────────────── */

interface BanquetEvent {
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

/** Local midnight of a YYYY-MM-DD date. */
function dateTs(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** "17:30" → "5:30 PM" */
function fmtHM(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  const h12 = h % 12 || 12;
  return `${h12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`;
}

/* ── Component ─────────────────────────────────────────────────── */

const CARD_H = 40;
const LANE_GAP = 4;

export default function UnitCalendar({ bookingsHref = "/dashboard/bookings" }: { bookingsHref?: string }) {
  return (
    <Suspense fallback={<SkeletonChart />}>
      <Calendar bookingsHref={bookingsHref} />
    </Suspense>
  );
}

function Calendar({ bookingsHref }: { bookingsHref: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view: "month" | "week" = searchParams.get("view") === "week" ? "week" : "month";
  const month = parseMonth(searchParams.get("month"));
  const week = parseWeek(searchParams.get("week"));

  const [data, setData] = useState(() => dashboardCached("calendar") ?? null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [hiddenStays, setHiddenStays] = useState<Stay[]>([]);
  const [hiddenPlatforms, setHiddenPlatforms] = useState<string[]>([]);
  const [payment, setPayment] = useState<"all" | "paid" | "unpaid">("all");
  const [showCleaning, setShowCleaning] = useState(true);
  const [selected, setSelected] = useState<Stayed | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    document.title = "Calendar";
    let live = true;
    dashboardGet("calendar").then((fresh) => {
      if (!live) return;
      if (fresh) {
        setData(fresh);
        setLoadedAt(Date.now());
      } else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [selected]);

  const units: Unit[] = useMemo(() => data?.properties ?? [], [data]);
  const unitName = (id: string) => units.find((u) => u.id === id)?.name ?? "—";
  const lastCleaned = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of (data?.cleaning ?? []) as Cleaning[]) {
      if (c.last_cleaned_at) m.set(c.propertyId, parseTs(c.last_cleaned_at));
    }
    return m;
  }, [data]);

  const stays: Stayed[] = useMemo(
    () =>
      ((data?.bookings ?? []) as Booking[])
        .filter((b) => b.status !== "CANCELLED")
        .map((b) => {
          const start = parseTs(b.checkIn);
          let end = parseTs(b.checkOut);
          if (!(end > start)) end = start + 3_600_000;
          const nights = Math.round((dayStart(end) - dayStart(start)) / DAY_MS);
          return { booking: b, stay: stayOf(b.stayType), start, end, nights };
        }),
    [data]
  );

  // Upcoming bookings that overlap on the same unit (usually an Airbnb import
  // over a direct booking): outlined red, with a note at the top.
  const clashes = useMemo(() => findClashes((data?.bookings ?? []) as Booking[]), [data]);
  const clashCount = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, others] of clashes) for (const o of others) ids.add([id, o.id].sort().join("|"));
    return ids.size;
  }, [clashes]);

  const platforms = useMemo(
    () => [...new Set(stays.map((s) => s.booking.platform).filter((p): p is string => !!p))].sort(),
    [stays]
  );

  const visible = stays.filter((s) => {
    if (hiddenStays.includes(s.stay)) return false;
    if (s.booking.platform && hiddenPlatforms.includes(s.booking.platform)) return false;
    if (payment !== "all" && (balanceOf(s.booking) > 0) !== (payment === "unpaid")) return false;
    return true;
  });
  const activeFilters =
    hiddenStays.length + hiddenPlatforms.length + (payment !== "all" ? 1 : 0) + (showCleaning ? 0 : 1);

  // Days on screen: the whole month, or one Sunday-to-Saturday week.
  const days = useMemo(() => {
    const start = view === "week" ? week : month;
    const d = new Date(start);
    const count = view === "week" ? 7 : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const today = dayStart(now);
    return Array.from({ length: count }, (_, i) => {
      const ts = addDays(start, i);
      const dow = new Date(ts).getDay();
      return { ts, dow, peak: dow === 5 || dow === 6 || dow === 0, today: ts === today };
    });
  }, [view, week, month, now]);
  const first = days[0].ts;
  const last = days[days.length - 1].ts;
  const colOf = (ts: number) => Math.round((dayStart(ts) - first) / DAY_MS);

  // Open with today near the left edge, like a booking board.
  const gridRef = useRef<HTMLDivElement>(null);
  const hasData = !!data;
  // In week view the seven days share the grid's width (at least 90px each).
  const [weekCol, setWeekCol] = useState<number | null>(null);
  useEffect(() => {
    const wrap = gridRef.current;
    if (!wrap) return;
    const todayEl = wrap.querySelector<HTMLElement>(".ec-dh.today");
    const corner = wrap.querySelector<HTMLElement>(".ec-corner");
    const lead = view === "week" ? 1 : 2; // days to keep visible before today
    wrap.scrollLeft = todayEl && corner ? Math.max(0, todayEl.offsetLeft - corner.offsetWidth - todayEl.offsetWidth * lead) : 0;
  }, [view, first, hasData, weekCol]);


  useEffect(() => {
    const wrap = gridRef.current;
    if (!wrap || view !== "week") return;
    const measure = () => {
      const corner = wrap.querySelector<HTMLElement>(".ec-corner");
      const free = wrap.clientWidth - (corner?.offsetWidth ?? 190);
      setWeekCol(Math.max(90, Math.floor(free / 7)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [view, hasData]);

  const shownUnits = units.filter((u) => u.name.toLowerCase().includes(query.trim().toLowerCase()));
  // Banquet venues and events, when the account has Banquets on.
  const venues = data?.banquets?.venues ?? [];
  const venueEvents = (data?.banquets?.events ?? []) as BanquetEvent[];
  const shownVenues = venues.filter((v) => v.name.toLowerCase().includes(query.trim().toLowerCase()));

  // Latest checkout so far per unit: the one that may still need cleaning.
  const latestCheckout = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stays) {
      if (s.end <= now && s.end > (m.get(s.booking.propertyId) ?? 0)) m.set(s.booking.propertyId, s.end);
    }
    return m;
  }, [stays, now]);

  function rowItems(unitId: string): Item[] {
    const items: Item[] = [];
    for (const s of visible) {
      if (s.booking.propertyId !== unitId) continue;
      // A stay covers its check-in day through the night before checkout.
      const from = dayStart(s.start);
      const to = s.nights > 0 ? addDays(dayStart(s.end), -1) : from;
      if (to >= first && from <= last) {
        items.push({
          kind: "stay",
          key: s.booking.id,
          from: Math.max(0, colOf(from)),
          to: Math.min(days.length - 1, colOf(to)),
          s,
          clippedL: from < first,
          clippedR: to > last,
        });
      }
      const out = dayStart(s.end);
      // Only the last cleaning time is recorded: a checkout before it was
      // cleaned; the unit's latest checkout after it is still due.
      const cleaned = (lastCleaned.get(unitId) ?? 0) >= s.end;
      const due = !cleaned && s.end === latestCheckout.get(unitId);
      if (showCleaning && (cleaned || due) && out >= first && out <= last) {
        items.push({ kind: "clean", key: "c-" + s.booking.id, from: colOf(out), to: colOf(out), cleaned, s });
      }
    }
    return items;
  }

  /** Shows the month or week holding ts, and keeps it in the URL. */
  function goTo(nextView: "month" | "week", ts: number) {
    const params = new URLSearchParams(searchParams.toString());
    if (nextView === "week") {
      params.set("view", "week");
      params.set("week", dateParam(parseWeek(dateParam(ts))));
      params.delete("month");
    } else {
      params.delete("view");
      params.delete("week");
      params.set("month", monthParam(ts));
    }
    // The native History API keeps useSearchParams in sync without a
    // server round trip (and works when the page opened with ?month=).
    window.history.replaceState(null, "", `${pathname}?${params}`);
  }
  function shift(n: number) {
    if (view === "week") return goTo("week", addDays(week, n * 7));
    const d = new Date(month);
    goTo("month", new Date(d.getFullYear(), d.getMonth() + n, 1).getTime());
  }
  function switchView(next: "month" | "week") {
    if (next === view) return;
    if (next === "month") return goTo("month", week);
    // Into week view: this week if today is in the month on screen, else its first week.
    const sameMonth = monthParam(month) === monthParam(now);
    goTo("week", sameMonth ? now : month);
  }

  function exportCsv() {
    const rows = visible
      .filter((s) => s.end > first && s.start < addDays(last, 1))
      .sort((a, b) => a.start - b.start)
      .map((s) => {
        const b = s.booking;
        return [
          unitName(b.propertyId),
          b.guestName,
          new Date(s.start).toLocaleString("en-PH"),
          new Date(s.end).toLocaleString("en-PH"),
          s.nights,
          b.stayType ?? STAYS[s.stay].label,
          b.platform ?? "",
          b.guestCount ?? "",
          b.totalFee ?? "",
          paidAmount(b),
          balanceOf(b),
          b.status,
        ];
      });
    const header = ["Unit", "Guest", "Check-in", "Check-out", "Nights", "Stay type", "Platform", "Guests", "Total", "Paid", "Balance", "Status"];
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = view === "week" ? `calendar-week-${dateParam(week)}.csv` : `calendar-${monthParam(month)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Sidebar numbers.
  const today = dayStart(now);
  const checkInsToday = stays.filter((s) => dayStart(s.start) === today).length;
  const occupied = new Set(stays.filter((s) => s.start <= now && now < s.end).map((s) => s.booking.propertyId));
  const upcoming = stays
    .filter((s) => s.start >= now)
    .sort((a, b) => a.start - b.start)
    .slice(0, 8);
  const checkouts = stays
    .filter((s) => s.end >= now)
    .sort((a, b) => a.end - b.end)
    .slice(0, 6);

  if (!data) {
    return failed ? (
      <div className="ec-error">Could not load the calendar. Check your connection and refresh the page.</div>
    ) : (
      <SkeletonChart />
    );
  }

  const periodLabel =
    view === "week"
      ? (() => {
          // "Dec 13 – 19, 2026", "Dec 27 – Jan 2, 2027" or "Dec 28, 2026 – Jan 3, 2027"
          const a = new Date(first);
          const b = new Date(last);
          const mon = (d: Date) => d.toLocaleDateString("en-PH", { month: "short" });
          if (a.getFullYear() !== b.getFullYear()) {
            return `${mon(a)} ${a.getDate()}, ${a.getFullYear()} – ${mon(b)} ${b.getDate()}, ${b.getFullYear()}`;
          }
          const right = a.getMonth() === b.getMonth() ? `${b.getDate()}` : `${mon(b)} ${b.getDate()}`;
          return `${mon(a)} ${a.getDate()} – ${right}, ${b.getFullYear()}`;
        })()
      : new Date(month).toLocaleDateString("en-PH", { month: "long", year: "numeric" });
  const unit = view === "week" ? "week" : "month";

  return (
    <div
      className={`ec${view === "week" ? " week" : ""}`}
      style={view === "week" && weekCol ? ({ "--ec-col": `${weekCol}px` } as React.CSSProperties) : undefined}
    >
      {/* Header */}
      <div className="ec-head">
        <div>
          <h1>Availability Calendar</h1>
          <p className="ec-sub">
            {units.length} unit{units.length === 1 ? "" : "s"} · read-only overview — add or edit bookings on the{" "}
            <Link href={bookingsHref}>Bookings page</Link>
          </p>
        </div>
        <div className="ec-tools">
          <div className="ec-pop-wrap">
            <button
              className={`ec-btn${activeFilters ? " on" : ""}`}
              onClick={() => setShowFilters((v) => !v)}
              aria-expanded={showFilters}
            >
              <Filter size={15} /> Filters{activeFilters ? ` · ${activeFilters}` : ""}
            </button>
            {showFilters && (
              <div className="ec-pop" role="dialog" aria-label="Filters">
                <div className="ec-pop-h">Stay type</div>
                {STAY_ORDER.map((k) => (
                  <label key={k} className="ec-check">
                    <input
                      type="checkbox"
                      checked={!hiddenStays.includes(k)}
                      onChange={() =>
                        setHiddenStays((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]))
                      }
                    />
                    <span className="ec-dot" style={{ background: STAYS[k].color }} /> {STAYS[k].label}
                  </label>
                ))}
                {platforms.length > 0 && <div className="ec-pop-h">Platform</div>}
                {platforms.map((p) => (
                  <label key={p} className="ec-check">
                    <input
                      type="checkbox"
                      checked={!hiddenPlatforms.includes(p)}
                      onChange={() =>
                        setHiddenPlatforms((h) => (h.includes(p) ? h.filter((x) => x !== p) : [...h, p]))
                      }
                    />
                    {platformIcon(p)} {p}
                  </label>
                ))}
                <div className="ec-pop-h">Payment</div>
                <div className="ec-seg">
                  {(["all", "paid", "unpaid"] as const).map((p) => (
                    <button key={p} className={payment === p ? "on" : ""} onClick={() => setPayment(p)}>
                      {p === "all" ? "All" : p === "paid" ? "Paid" : "Unpaid"}
                    </button>
                  ))}
                </div>
                <label className="ec-check" style={{ marginTop: 10 }}>
                  <input type="checkbox" checked={showCleaning} onChange={() => setShowCleaning((v) => !v)} />
                  Show cleaning
                </label>
                <div className="ec-pop-foot">
                  <button
                    className="ec-link"
                    onClick={() => {
                      setHiddenStays([]);
                      setHiddenPlatforms([]);
                      setPayment("all");
                      setShowCleaning(true);
                    }}
                  >
                    Clear filters
                  </button>
                  <button className="ec-btn sm" onClick={() => setShowFilters(false)}>
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="ec-view" role="group" aria-label="Calendar view">
            {(["month", "week"] as const).map((v) => (
              <button key={v} className={view === v ? "on" : ""} aria-pressed={view === v} onClick={() => switchView(v)}>
                {v === "month" ? "Month" : "Week"}
              </button>
            ))}
          </div>
          <div className="ec-pnav">
            <button className="ec-nav" onClick={() => shift(-1)} aria-label={`Previous ${unit}`}>
              <ChevronLeft size={16} />
            </button>
            <span className="ec-month">{periodLabel}</span>
            <button className="ec-nav" onClick={() => shift(1)} aria-label={`Next ${unit}`}>
              <ChevronRight size={16} />
            </button>
          </div>
          <button className="ec-btn" onClick={() => goTo(view, now)}>
            Today
          </button>
          <button className="ec-btn" onClick={exportCsv}>
            <Download size={15} /> Export
          </button>
          {loadedAt && <span className="ec-loaded">Loaded {fmtTime(loadedAt)}</span>}
        </div>
      </div>

      {clashCount > 0 && (
        <div className="ec-clash-note" role="alert">
          <strong>⚠ {clashCount === 1 ? "Two bookings overlap" : `${clashCount} pairs of bookings overlap`}</strong> on the same
          unit (outlined in red below), usually an Airbnb booking that synced in after a direct one. Move or cancel one of each
          pair on the <Link href={bookingsHref}>Bookings page</Link>.
        </div>
      )}

      {/* Legend */}
      <div className="ec-legend">
        <span className="ec-legend-h">Legend</span>
        <span className="ec-lg">
          <span className="ec-sw peak" /> Fri–Sun · higher rates
        </span>
        {STAY_ORDER.map((k) => (
          <span key={k} className="ec-lg">
            <span className="ec-dot" style={{ background: STAYS[k].color }} /> {STAYS[k].icon} {STAYS[k].label}
          </span>
        ))}
        <span className="ec-lg">
          <span className="ec-dot" style={{ background: "var(--danger)" }} /> 🏡 Airbnb
        </span>
        {venues.length > 0 && (
          <span className="ec-lg">
            <span className="ec-dot" style={{ background: "var(--violet)" }} /> 🎉 Banquet event
          </span>
        )}
        <span className="ec-lg">🧹 Cleaning due</span>
        <span className="ec-lg">
          <span className="ec-dot" style={{ background: "var(--green)" }} /> ✓ Cleaned
        </span>
        <span className="ec-lg">
          <span className="ec-dot sm" style={{ background: "var(--green)" }} /> Paid
        </span>
        <span className="ec-lg">
          <span className="ec-dot sm" style={{ background: "var(--amber)" }} /> Unpaid
        </span>
      </div>

      {/* Search */}
      <div className="ec-searchbar">
        <label className="ec-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find unit by name or number…"
            aria-label="Find unit"
          />
        </label>
        <span className="ec-count">
          {shownUnits.length} of {units.length} units
        </span>
      </div>

      <div className="ec-layout">
        {/* Grid */}
        <div className="ec-grid-wrap" ref={gridRef}>
          <div className="ec-grid" style={{ gridTemplateColumns: `var(--ec-name) repeat(${days.length}, var(--ec-col))` }}>
            <div className="ec-corner">Unit</div>
            {days.map((d) => (
              <div key={d.ts} className={`ec-dh${d.peak ? " peak" : ""}${d.today ? " today" : ""}`}>
                <span className="dow">{new Date(d.ts).toLocaleDateString("en-PH", { weekday: "short" })}</span>
                <span className="num">{new Date(d.ts).getDate()}</span>
              </div>
            ))}

            {shownUnits.map((u) => {
              const items = rowItems(u.id);
              const lanes = packLanes(items);
              const height = Math.max(1, lanes.length) * (CARD_H + LANE_GAP) + 10;
              const inMonth = items.filter((i) => i.kind === "stay");
              const dayCount = inMonth.filter((i) => i.kind === "stay" && i.s.stay === "day").length;
              const nightCount = inMonth.length - dayCount;
              const isOccupied = occupied.has(u.id);
              return (
                <div key={u.id} className="ec-row" style={{ gridColumn: `1 / span ${days.length + 1}` }}>
                  <div className="ec-unit" style={{ minHeight: height }}>
                    <div className="name">{u.name}</div>
                    <div className="chips">
                      <span title={`Day stays this ${unit}`}>☀️ {dayCount}</span>
                      <span title={`Night and long stays this ${unit}`}>🌙 {nightCount}</span>
                      <span className={`state${isOccupied ? " occ" : ""}`}>{isOccupied ? "Occupied" : "Free now"}</span>
                    </div>
                  </div>
                  <div className="ec-track" style={{ height, width: `calc(var(--ec-col) * ${days.length})` }}>
                    {days.map((d, i) => (
                      <div
                        key={d.ts}
                        className={`ec-cell${d.peak ? " peak" : ""}${d.today ? " today" : ""}`}
                        style={{ left: `calc(var(--ec-col) * ${i})` }}
                      />
                    ))}
                    {lanes.map((lane, li) =>
                      lane.map((it) => {
                        const style = {
                          left: `calc(var(--ec-col) * ${it.from} + 2px)`,
                          width: `calc(var(--ec-col) * ${it.to - it.from + 1} - 4px)`,
                          top: 5 + li * (CARD_H + LANE_GAP),
                          height: CARD_H,
                        };
                        if (it.kind === "clean") {
                          return (
                            <div
                              key={it.key}
                              className={`ec-clean${it.cleaned ? " done" : ""}`}
                              style={style}
                              title={`${it.cleaned ? "Cleaned" : "Cleaning due"} after ${it.s.booking.guestName} checks out (${fmtTime(it.s.end)})`}
                            >
                              {it.cleaned ? "✓" : "🧹"}
                              <span>{it.cleaned ? "Clean" : "Due"}</span>
                            </div>
                          );
                        }
                        const b = it.s.booking;
                        const balance = balanceOf(b);
                        const color = isAirbnb(b.platform) ? "var(--danger)" : STAYS[it.s.stay].color;
                        const nightsLabel = it.s.nights > 0 ? `${it.s.nights}n` : "Day";
                        const clash = clashes.get(b.id);
                        return (
                          <button
                            key={it.key}
                            className={`ec-card${b.status === "CHECKED_OUT" ? " past" : ""}${it.clippedL ? " cl" : ""}${it.clippedR ? " cr" : ""}${clash ? " clash" : ""}`}
                            style={{ ...style, background: color }}
                            onClick={() => setSelected(it.s)}
                            aria-label={`${b.guestName}, ${unitName(b.propertyId)}, ${fmtDay(it.s.start)} to ${fmtDay(it.s.end)}, ${balance > 0 ? "unpaid" : "paid"}${clash ? `, clashes with ${clash.map((o) => o.guestName).join(" and ")}` : ""}`}
                          >
                            <span className="l1">
                              {clash && <span aria-hidden>⚠</span>}
                              <span aria-hidden>{STAYS[it.s.stay].icon}</span>
                              {b.platform && <span aria-hidden>{platformIcon(b.platform)}</span>}
                              <span className="nm">{b.guestName}</span>
                            </span>
                            <span className="l2">
                              {nightsLabel}
                              {b.guestCount ? ` · 👤${b.guestCount}` : ""}
                              {b.totalFee ? ` · ${peso(Number(b.totalFee))}` : ""}
                            </span>
                            <span className={`pay${balance > 0 ? " due" : ""}`} aria-hidden />
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}

            {/* Banquet venues, below the units */}
            {shownVenues.length > 0 && (
              <div className="ec-section" style={{ gridColumn: `1 / span ${days.length + 1}` }}>
                <span>Venues</span>
              </div>
            )}
            {shownVenues.map((v) => {
              const items = venueEvents
                .filter((e) => e.venue_id === v.id)
                .map((e) => ({ e, from: colOf(dateTs(e.event_date)), to: colOf(dateTs(e.event_date)) }))
                .filter((it) => it.from >= 0 && it.from < days.length);
              const lanes = packLanes(items);
              const height = Math.max(1, lanes.length) * (CARD_H + LANE_GAP) + 10;
              return (
                <div key={v.id} className="ec-row" style={{ gridColumn: `1 / span ${days.length + 1}` }}>
                  <div className="ec-unit" style={{ minHeight: height }}>
                    <div className="name">{v.name}</div>
                    <div className="chips">
                      <span title={`Events this ${unit}`}>🎉 {items.length}</span>
                      {v.capacity ? <span title="Capacity">👥 {v.capacity}</span> : null}
                    </div>
                  </div>
                  <div className="ec-track" style={{ height, width: `calc(var(--ec-col) * ${days.length})` }}>
                    {days.map((d, i) => (
                      <div
                        key={d.ts}
                        className={`ec-cell${d.peak ? " peak" : ""}${d.today ? " today" : ""}`}
                        style={{ left: `calc(var(--ec-col) * ${i})` }}
                      />
                    ))}
                    {lanes.map((lane, li) =>
                      lane.map(({ e, from }) => (
                        <Link
                          key={e.id}
                          href={`/banquets?event=${e.id}`}
                          className={`ec-card ec-event${e.status === "INQUIRY" ? " inq" : ""}${e.status === "COMPLETED" ? " past" : ""}`}
                          style={{
                            left: `calc(var(--ec-col) * ${from} + 2px)`,
                            width: "calc(var(--ec-col) - 4px)",
                            top: 5 + li * (CARD_H + LANE_GAP),
                            height: CARD_H,
                          }}
                          title={`${e.client_name}${e.event_type ? " · " + e.event_type : ""} · ${fmtHM(e.start_time)}–${fmtHM(e.end_time)}${e.pax ? " · " + e.pax + " pax" : ""}${e.status === "INQUIRY" ? " (inquiry)" : ""}`}
                          aria-label={`${e.client_name}, ${v.name}, ${fmtDay(dateTs(e.event_date))}, ${fmtHM(e.start_time)} to ${fmtHM(e.end_time)}, ${e.status.toLowerCase()}`}
                        >
                          <span className="l1">
                            <span className="nm">{e.client_name}</span>
                          </span>
                          <span className="l2">
                            {fmtHM(e.start_time)}
                            {e.status === "INQUIRY" ? " · Inquiry" : e.pax ? ` · 👤${e.pax}` : ""}
                          </span>
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {shownUnits.length === 0 && (
            <div className="ec-empty-state">
              {units.length === 0 ? "No units yet — add one to see its availability here." : `No unit matches “${query}”.`}
            </div>
          )}
        </div>

        {/* Sidebar */}
        <aside className="ec-side">
          <section className="ec-box">
            <h3>Today at a glance</h3>
            <div className="ec-sum hero">
              <b>{checkInsToday}</b>
              <span>Check-ins today</span>
            </div>
            <div className="ec-sum-row">
              <div className="ec-sum">
                <b>{occupied.size}</b>
                <span>Occupied now</span>
              </div>
              <div className="ec-sum">
                <b>{Math.max(0, units.length - occupied.size)}</b>
                <span>Available</span>
              </div>
            </div>
          </section>

          <section className="ec-box">
            <h3>Upcoming check-ins</h3>
            {upcoming.length === 0 && <p className="ec-none">No upcoming check-ins.</p>}
            {upcoming.map((s) => (
              <button key={s.booking.id} className="ec-up" onClick={() => setSelected(s)}>
                <span className="d">
                  {fmtDay(s.start)}
                  <small>{fmtTime(s.start)}</small>
                </span>
                <span className="info">
                  <b>{s.booking.guestName}</b>
                  <small>
                    {unitName(s.booking.propertyId)} · {STAYS[s.stay].label}
                    {s.booking.guestCount ? ` · ${s.booking.guestCount} guests` : ""}
                  </small>
                </span>
                <span className="ec-dot" style={{ background: STAYS[s.stay].color }} />
              </button>
            ))}
          </section>

          <section className="ec-box">
            <h3>Upcoming check-outs</h3>
            {checkouts.length === 0 && <p className="ec-none">No upcoming check-outs.</p>}
            {checkouts.map((s) => (
              <button key={s.booking.id} className="ec-up" onClick={() => setSelected(s)}>
                <span className="d">
                  {fmtDay(s.end)}
                  <small>{fmtTime(s.end)}</small>
                </span>
                <span className="info">
                  <b>{s.booking.guestName}</b>
                  <small>{unitName(s.booking.propertyId)}</small>
                </span>
                <span className="ec-dot" style={{ background: STAYS[s.stay].color }} />
              </button>
            ))}
          </section>
        </aside>
      </div>

      {/* Booking details */}
      {selected && (
        <div className="ec-modal-bg" onClick={() => setSelected(null)}>
          <div
            className="ec-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Booking for ${selected.booking.guestName}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ec-modal-h" style={{ background: isAirbnb(selected.booking.platform) ? "var(--danger)" : STAYS[selected.stay].color }}>
              <div>
                <small>{unitName(selected.booking.propertyId)}</small>
                <h2>{selected.booking.guestName}</h2>
              </div>
              <button onClick={() => setSelected(null)} aria-label="Close" autoFocus>
                <X size={18} />
              </button>
            </div>
            {clashes.get(selected.booking.id) && (
              <p className="ec-clash-note in-modal">
                <strong>⚠ Double-booked</strong> with{" "}
                {clashes
                  .get(selected.booking.id)!
                  .map((o) => `${o.guestName} (${fmtDay(parseTs(o.checkIn))} – ${fmtDay(parseTs(o.checkOut))})`)
                  .join(" and ")}
                . Move or cancel one of them on the Bookings page.
              </p>
            )}
            <dl className="ec-dl">
              <dt>Check-in</dt>
              <dd>
                {fmtDay(selected.start)}, {fmtTime(selected.start)}
              </dd>
              <dt>Check-out</dt>
              <dd>
                {fmtDay(selected.end)}, {fmtTime(selected.end)}
              </dd>
              <dt>Stay</dt>
              <dd>
                {STAYS[selected.stay].icon} {selected.booking.stayType ?? STAYS[selected.stay].label}
                {selected.nights > 0 ? ` · ${selected.nights} night${selected.nights === 1 ? "" : "s"}` : ""}
              </dd>
              {selected.booking.platform && (
                <>
                  <dt>Platform</dt>
                  <dd>
                    {platformIcon(selected.booking.platform)} {selected.booking.platform}
                  </dd>
                </>
              )}
              {!!selected.booking.guestCount && (
                <>
                  <dt>Guests</dt>
                  <dd>{selected.booking.guestCount}</dd>
                </>
              )}
              <dt>Total</dt>
              <dd>{selected.booking.totalFee ? peso(Number(selected.booking.totalFee)) : "—"}</dd>
              <dt>Paid</dt>
              <dd>{peso(paidAmount(selected.booking))}</dd>
              <dt>Balance</dt>
              <dd className={balanceOf(selected.booking) > 0 ? "due" : "ok"}>
                {balanceOf(selected.booking) > 0 ? peso(balanceOf(selected.booking)) : "Fully paid"}
              </dd>
              <dt>Status</dt>
              <dd>{selected.booking.status.replace(/_/g, " ").toLowerCase()}</dd>
            </dl>
            <div className="ec-modal-f">
              <Link href={bookingsHref} className="ec-btn primary">
                Open Bookings
              </Link>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .ec { --ec-col: 64px; --ec-name: 190px; color: var(--brand-text); }
        @media (max-width: 640px) { .ec { --ec-col: 56px; --ec-name: 116px; } }
        .ec-head { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; flex-wrap:wrap; margin-bottom:16px; }
        .ec-head h1 { font-size:24px; font-weight:800; letter-spacing:-.02em; margin:0; }
        .ec-sub { font-size:13px; color:var(--brand-text-muted); margin-top:4px; }
        .ec-sub a { color:var(--teal); font-weight:700; text-decoration:none; }
        .ec-sub a:hover { text-decoration:underline; }
        .ec-tools { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
        .ec-btn { display:inline-flex; align-items:center; gap:6px; height:36px; padding:0 14px; border-radius:10px; border:1px solid var(--line-2); background:var(--card); color:var(--brand-text); font-size:13px; font-weight:700; cursor:pointer; text-decoration:none; }
        .ec-btn:hover { border-color:var(--teal); }
        .ec-btn.on { border-color:var(--teal); color:var(--teal); }
        .ec-btn.sm { height:30px; padding:0 12px; }
        .ec-btn.primary { background:var(--brand-primary); border-color:var(--brand-primary); color:#fff; }
        .ec-nav { width:36px; height:36px; display:inline-flex; align-items:center; justify-content:center; border-radius:10px; border:1px solid var(--line-2); background:var(--card); color:var(--brand-text); cursor:pointer; }
        .ec-nav:hover { border-color:var(--teal); }
        .ec-month { font-weight:800; font-size:15px; min-width:136px; text-align:center; }
        .ec-pnav { display:inline-flex; align-items:center; gap:8px; }
        @media (max-width: 640px) { .ec-month { min-width:0; flex:1; } .ec-pnav { flex:1 1 100%; justify-content:space-between; order:-1; } }
        .ec-view { display:inline-flex; height:36px; padding:3px; border:1px solid var(--line-2); border-radius:10px; background:var(--card); }
        .ec-view button { border:0; background:transparent; color:var(--brand-text-muted); font-size:12.5px; font-weight:700; padding:0 12px; border-radius:7px; cursor:pointer; }
        .ec-view button.on { background:var(--teal); color:#fff; }
        .ec.week .ec-dh .dow { font-size:10.5px; }
        .ec.week .ec-dh .num { font-size:17px; }
        .ec.week .ec-card .l1 { font-size:12.5px; }
        .ec.week .ec-card .l2 { font-size:11px; }
        .ec-loaded { font-size:11.5px; color:var(--brand-text-muted); }
        .ec-pop-wrap { position:relative; }
        .ec-pop { position:absolute; z-index:40; top:42px; left:0; width:250px; background:var(--card); border:1px solid var(--line-2); border-radius:12px; box-shadow:var(--shadow); padding:12px 14px; }
        .ec-pop-h { font-size:10.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:var(--brand-text-muted); margin:10px 0 6px; }
        .ec-pop-h:first-child { margin-top:0; }
        .ec-check { display:flex; align-items:center; gap:8px; font-size:13px; font-weight:600; padding:3px 0; cursor:pointer; }
        .ec-check input { accent-color: var(--teal); width:15px; height:15px; }
        .ec-seg { display:flex; border:1px solid var(--line-2); border-radius:9px; padding:2px; }
        .ec-seg button { flex:1; border:0; background:transparent; color:var(--brand-text-muted); font-weight:700; font-size:12.5px; padding:5px 0; border-radius:7px; cursor:pointer; }
        .ec-seg button.on { background:var(--teal); color:#fff; }
        .ec-pop-foot { display:flex; justify-content:space-between; align-items:center; margin-top:12px; padding-top:10px; border-top:1px solid var(--line); }
        .ec-link { border:0; background:none; color:var(--brand-text-muted); font-size:12.5px; font-weight:700; cursor:pointer; padding:0; }
        .ec-link:hover { color:var(--danger); }

        .ec-legend { display:flex; flex-wrap:wrap; align-items:center; gap:8px 18px; padding:11px 16px; border:1px solid var(--line); border-radius:12px; background:var(--card); margin-bottom:14px; }
        .ec-legend-h { font-size:10.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:var(--brand-text-muted); }
        .ec-lg { display:inline-flex; align-items:center; gap:6px; font-size:12.5px; font-weight:600; color:var(--brand-text-muted); }
        .ec-dot { width:10px; height:10px; border-radius:50%; flex:none; display:inline-block; }
        .ec-dot.sm { width:8px; height:8px; }
        .ec-sw { width:14px; height:12px; border-radius:3px; }
        .ec-sw.peak, .ec-dh.peak, .ec-cell.peak { background: color-mix(in srgb, var(--amber) 9%, transparent); }

        .ec-searchbar { display:flex; align-items:center; gap:14px; flex-wrap:wrap; margin-bottom:14px; }
        .ec-search { display:flex; align-items:center; gap:8px; width:min(100%, 330px); height:40px; padding:0 14px; border:1px solid var(--line-2); border-radius:10px; background:var(--card); color:var(--brand-text-muted); }
        .ec-search:focus-within { border-color:var(--teal); }
        .ec-search input { flex:1; border:0; outline:0; background:transparent; color:var(--brand-text); font-size:13.5px; min-width:0; }
        .ec-count { font-size:12.5px; color:var(--brand-text-muted); font-weight:600; }

        .ec-layout { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:18px; align-items:start; }
        @media (max-width: 1180px) { .ec-layout { grid-template-columns:minmax(0,1fr); } }
        .ec-grid-wrap { position:relative; border:1px solid var(--line); border-radius:14px; background:var(--card); box-shadow:var(--shadow-s); overflow:auto; max-height:calc(100vh - 150px); }
        .ec-grid { display:grid; width:max-content; }
        .ec-corner, .ec-dh { position:sticky; top:0; z-index:6; background:var(--card); border-bottom:1px solid var(--line-2); }
        .ec-corner { left:0; z-index:8; display:flex; align-items:center; padding:0 14px; font-size:10.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:var(--brand-text-muted); border-right:1px solid var(--line-2); }
        .ec-dh { display:flex; flex-direction:column; align-items:center; padding:8px 0 7px; border-left:1px solid var(--line); }
        .ec-dh.peak { background: color-mix(in srgb, var(--amber) 9%, var(--card)); }
        .ec-dh .dow { font-size:9.5px; font-weight:800; text-transform:uppercase; color:var(--brand-text-muted); }
        .ec-dh .num { font-size:14px; font-weight:800; margin-top:1px; }
        .ec-dh.today { box-shadow: inset 0 0 0 2px var(--teal); border-radius:6px; }
        .ec-dh.today .num { color:var(--teal); }

        .ec-row { display:flex; border-bottom:1px solid var(--line); }
        .ec-row:last-child { border-bottom:0; }
        .ec-unit { position:sticky; left:0; z-index:5; width:var(--ec-name); flex:none; background:var(--card); border-right:1px solid var(--line-2); padding:10px 12px; display:flex; flex-direction:column; justify-content:center; gap:6px; }
        .ec-unit .name { font-size:13px; font-weight:800; line-height:1.3; overflow-wrap:anywhere; }
        .ec-unit .chips { display:flex; flex-wrap:wrap; gap:4px; }
        .ec-unit .chips span { font-size:10.5px; font-weight:700; padding:1px 6px; border-radius:6px; background:var(--bg-2); color:var(--brand-text-muted); }
        .ec-unit .chips .state.occ { background: color-mix(in srgb, var(--teal) 15%, transparent); color:var(--teal); }
        .ec-track { position:relative; flex:none; }
        .ec-cell { position:absolute; top:0; bottom:0; width:var(--ec-col); border-left:1px solid var(--line); }
        .ec-cell.today { background: color-mix(in srgb, var(--teal) 7%, transparent); border-left:2px solid var(--teal); }

        .ec-card { position:absolute; z-index:2; border:0; border-radius:8px; color:#fff; text-align:left; padding:4px 7px; display:flex; flex-direction:column; justify-content:center; gap:1px; overflow:hidden; cursor:pointer; font:inherit; box-shadow:0 1px 2px rgba(0,0,0,.15); transition: transform .1s, box-shadow .12s; }
        .ec-card:hover, .ec-card:focus-visible { transform:translateY(-1px); box-shadow:0 6px 16px rgba(0,0,0,.22); z-index:4; outline:none; }
        .ec-card:focus-visible { box-shadow:0 0 0 2px var(--card), 0 0 0 4px var(--teal); }
        .ec-card.clash { box-shadow:0 0 0 2px var(--card), 0 0 0 4px var(--danger); z-index:3; }
        .ec-clash-note { margin:0 0 12px; padding:10px 14px; border-radius:12px; border:1px solid var(--bad-line); background:var(--bad-bg); color:var(--bad-ink); font-size:13.5px; line-height:1.45; }
        .ec-clash-note a { color:inherit; font-weight:700; text-decoration:underline; }
        .ec-clash-note.in-modal { margin:12px 16px 0; }
        .ec-card.past { opacity:.6; }
        .ec-card.cl { border-top-left-radius:0; border-bottom-left-radius:0; }
        .ec-card.cr { border-top-right-radius:0; border-bottom-right-radius:0; }
        .ec-card .l1 { display:flex; align-items:center; gap:3px; font-size:11.5px; font-weight:800; white-space:nowrap; min-width:0; padding-right:8px; }
        .ec-card .l1 > span[aria-hidden] { font-size:10px; flex:none; }
        .ec-card .nm { overflow:hidden; text-overflow:ellipsis; }
        .ec-card .l2 { font-size:10px; font-weight:700; opacity:.92; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .ec-card .pay { position:absolute; top:4px; right:4px; width:8px; height:8px; border-radius:50%; background:var(--green); box-shadow:0 0 0 1.5px #fff; }
        .ec-card .pay.due { background:var(--amber); }
        .ec-clean { position:absolute; z-index:1; display:flex; align-items:center; justify-content:center; gap:4px; border-radius:8px; font-size:11px; font-weight:800; border:1.5px dashed var(--line-2); color:var(--brand-text-muted); background:var(--card); }
        .ec-clean.done { border:0; background:var(--green); color:#fff; }
        .ec-event { background:var(--violet); text-decoration:none; }
        .ec-event.inq { background:var(--card); color:var(--violet); border:1.5px dashed var(--violet); box-shadow:none; }
        .ec-section { position:relative; display:flex; border-bottom:1px solid var(--line-2); background:var(--bg-2); }
        .ec-section span { position:sticky; left:0; padding:6px 14px; font-size:10.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:var(--brand-text-muted); }
        @media (max-width: 640px) { .ec-clean span { display:none; } }

        .ec-empty-state, .ec-error { padding:48px 20px; text-align:center; color:var(--brand-text-muted); font-size:13.5px; }
        .ec-error { border:1px solid var(--line); border-radius:14px; background:var(--card); }

        .ec-side { display:flex; flex-direction:column; gap:14px; }
        @media (min-width: 1181px) { .ec-side { position:sticky; top:12px; } }
        .ec-box { border:1px solid var(--line); border-radius:14px; background:var(--card); box-shadow:var(--shadow-s); padding:16px; }
        .ec-box h3 { font-size:10.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:var(--brand-text-muted); margin:0 0 12px; }
        .ec-sum { border:1px solid var(--line); border-radius:11px; padding:11px 13px; display:flex; flex-direction:column; }
        .ec-sum b { font-size:24px; font-weight:800; letter-spacing:-.02em; line-height:1.1; }
        .ec-sum span { font-size:11.5px; color:var(--brand-text-muted); font-weight:600; margin-top:3px; }
        .ec-sum.hero { background: color-mix(in srgb, var(--teal) 9%, transparent); border-color: color-mix(in srgb, var(--teal) 30%, transparent); margin-bottom:8px; }
        .ec-sum.hero b { color:var(--teal); }
        .ec-sum-row { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
        .ec-up { display:flex; align-items:center; gap:10px; width:100%; padding:9px 4px; border:0; border-top:1px solid var(--line); background:none; color:inherit; text-align:left; cursor:pointer; font:inherit; border-radius:6px; }
        .ec-box h3 + .ec-up { border-top:0; }
        .ec-up:hover { background:var(--bg-2); }
        .ec-up .d { font-size:11.5px; font-weight:800; min-width:50px; display:flex; flex-direction:column; }
        .ec-up small { font-size:10.5px; color:var(--brand-text-muted); font-weight:600; }
        .ec-up .info { flex:1; min-width:0; display:flex; flex-direction:column; }
        .ec-up .info b, .ec-up .info small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ec-up .info b { font-size:13px; }
        .ec-none { font-size:12.5px; color:var(--brand-text-muted); margin:0; }

        .ec-modal-bg { position:fixed; inset:0; z-index:100; background:rgba(15,20,25,.45); display:flex; align-items:center; justify-content:center; padding:16px; }
        .ec-modal { width:min(100%, 400px); background:var(--card); border-radius:16px; overflow:hidden; box-shadow:var(--shadow); }
        .ec-modal-h { display:flex; justify-content:space-between; align-items:flex-start; padding:16px 18px; color:#fff; }
        .ec-modal-h small { font-size:11.5px; font-weight:700; opacity:.9; }
        .ec-modal-h h2 { font-size:18px; font-weight:800; margin:2px 0 0; }
        .ec-modal-h button { border:0; background:rgba(255,255,255,.2); color:#fff; width:32px; height:32px; border-radius:9px; display:flex; align-items:center; justify-content:center; cursor:pointer; }
        .ec-dl { display:grid; grid-template-columns:auto 1fr; gap:9px 16px; padding:16px 18px; margin:0; font-size:13.5px; }
        .ec-dl dt { color:var(--brand-text-muted); font-weight:600; }
        .ec-dl dd { margin:0; font-weight:700; text-transform:none; }
        .ec-dl dd.due { color:var(--amber); }
        .ec-dl dd.ok { color:var(--green); }
        .ec-dl dt:last-of-type + dd { text-transform:capitalize; }
        .ec-modal-f { padding:0 18px 18px; display:flex; justify-content:flex-end; }
      `}</style>
    </div>
  );
}
