// Philippine holidays fixed by law (RA 9492 and later amendments), plus the
// Holy Week days computed from Easter. Holidays set each year by proclamation
// (Eid'l Fitr, Eid'l Adha, Chinese New Year, extra special days) are not
// here: owners add them on the staffing settings page. Pure; tested with `npm test`.

import type { Holiday } from "./pay";

/** Easter Sunday (Gregorian), "YYYY-MM-DD". */
export function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const shift = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return iso(y, m, d + days);
};

/** Last Monday of August. */
function heroesDay(year: number) {
  const last = new Date(Date.UTC(year, 7, 31));
  return iso(year, 8, 31 - ((last.getUTCDay() + 6) % 7));
}

export function phHolidays(year: number): Holiday[] {
  const e = easter(year);
  const list: Holiday[] = [
    { date: iso(year, 1, 1), type: "REGULAR", name: "New Year's Day" },
    { date: shift(e, -3), type: "REGULAR", name: "Maundy Thursday" },
    { date: shift(e, -2), type: "REGULAR", name: "Good Friday" },
    { date: shift(e, -1), type: "SPECIAL", name: "Black Saturday" },
    { date: iso(year, 4, 9), type: "REGULAR", name: "Araw ng Kagitingan" },
    { date: iso(year, 5, 1), type: "REGULAR", name: "Labor Day" },
    { date: iso(year, 6, 12), type: "REGULAR", name: "Independence Day" },
    { date: iso(year, 8, 21), type: "SPECIAL", name: "Ninoy Aquino Day" },
    { date: heroesDay(year), type: "REGULAR", name: "National Heroes Day" },
    { date: iso(year, 11, 1), type: "SPECIAL", name: "All Saints' Day" },
    { date: iso(year, 11, 30), type: "REGULAR", name: "Bonifacio Day" },
    { date: iso(year, 12, 8), type: "SPECIAL", name: "Feast of the Immaculate Conception" },
    { date: iso(year, 12, 25), type: "REGULAR", name: "Christmas Day" },
    { date: iso(year, 12, 30), type: "REGULAR", name: "Rizal Day" },
    { date: iso(year, 12, 31), type: "SPECIAL", name: "Last Day of the Year" },
  ];
  // Araw ng Kagitingan can fall in Holy Week; keep one entry per date (regular wins).
  const byDate = new Map<string, Holiday>();
  for (const h of list) if (!byDate.has(h.date) || h.type === "REGULAR") byDate.set(h.date, h);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
