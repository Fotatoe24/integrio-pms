// Income from every source in one shape, so Financials, Reports and the
// Receivers page add money up the same way. Pure helpers: safe to import
// from client and server code.

export type IncomeSource = "rooms" | "pos" | "banquet";

export const INCOME_SOURCES: Record<IncomeSource, { label: string; color: string }> = {
  rooms: { label: "Rooms", color: "var(--teal)" },
  pos: { label: "Restaurant", color: "var(--amber)" },
  banquet: { label: "Banquets", color: "var(--violet)" },
};

/** One movement of money. Refunds are negative. */
export interface IncomeRow {
  source: IncomeSource;
  /** Manila calendar date, YYYY-MM-DD. */
  date: string;
  amount: number;
  /** Who received it: a Receiver name, or null when nobody was recorded. */
  receiver: string | null;
}

/** The Manila date (YYYY-MM-DD) of a timestamp or date string. */
export function manilaDate(value: string | number | Date): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

export type IncomePeriod = "this-month" | "last-month" | "12-months";

export const INCOME_PERIODS: { id: IncomePeriod; label: string }[] = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "12-months", label: "Last 12 months" },
];

function monthStart(today: string, back: number) {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return d.toISOString().slice(0, 10);
}

/** First and last Manila day (inclusive) of a period. */
export function periodRange(period: IncomePeriod, today = manilaDate(Date.now())) {
  if (period === "this-month") return { from: monthStart(today, 0), to: today };
  if (period === "last-month") {
    const from = monthStart(today, 1);
    const [y, m] = from.split("-").map(Number);
    return { from, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  return { from: monthStart(today, 11), to: today };
}

/** The first day income queries need to reach back to. */
export function incomeSince(today = manilaDate(Date.now())) {
  return monthStart(today, 11);
}

export function inPeriod(rows: IncomeRow[], period: IncomePeriod, today?: string) {
  const { from, to } = periodRange(period, today);
  return rows.filter((r) => r.date >= from && r.date <= to);
}

/** Net total per source (refunds already negative). */
export function totalsBySource(rows: IncomeRow[]): Record<IncomeSource, number> {
  const t: Record<IncomeSource, number> = { rooms: 0, pos: 0, banquet: 0 };
  for (const r of rows) t[r.source] += r.amount;
  return t;
}

export interface ReceiverTotals {
  receiver: string | null;
  bySource: Record<IncomeSource, number>;
  total: number;
}

/**
 * Net collections per receiver, largest first. Receivers listed in
 * `known` always appear, even with nothing collected; money with no
 * receiver comes last.
 */
export function totalsByReceiver(rows: IncomeRow[], known: string[] = []): ReceiverTotals[] {
  const map = new Map<string | null, ReceiverTotals>();
  const get = (name: string | null) => {
    let t = map.get(name);
    if (!t) {
      t = { receiver: name, bySource: { rooms: 0, pos: 0, banquet: 0 }, total: 0 };
      map.set(name, t);
    }
    return t;
  };
  for (const name of known) get(name);
  for (const r of rows) {
    const t = get(r.receiver?.trim() || null);
    t.bySource[r.source] += r.amount;
    t.total += r.amount;
  }
  return [...map.values()].sort((a, b) => {
    if (a.receiver === null) return 1;
    if (b.receiver === null) return -1;
    return b.total - a.total || a.receiver.localeCompare(b.receiver);
  });
}

/** Net income per source for each of the last `count` months, oldest first. */
export function monthlyBySource(rows: IncomeRow[], count = 6, today = manilaDate(Date.now())) {
  const months = Array.from({ length: count }, (_, i) => {
    const key = monthStart(today, count - 1 - i).slice(0, 7);
    const [y, m] = key.split("-").map(Number);
    const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-PH", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    });
    return { key, month: label, rooms: 0, pos: 0, banquet: 0 };
  });
  const byKey = new Map(months.map((m) => [m.key, m]));
  for (const r of rows) {
    const m = byKey.get(r.date.slice(0, 7));
    if (m) m[r.source] += r.amount;
  }
  return months;
}
