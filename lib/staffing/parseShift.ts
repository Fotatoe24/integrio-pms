// Quick shift entry: turns text such as "9-5", "9a-5p", "9:30am-6pm" or
// "22:00-06:00" into start and end times. Pure and dependency-free (tested
// with `npm test`), shared by the schedule grid and the API.
//
// Rules:
// - am/pm is taken as written ("12a" is midnight, "12p" noon).
// - A leading zero or an hour above 12 means 24-hour time ("06:00", "17").
// - Any other time could be morning or evening. When only one side is like
//   that, it takes the reading that makes the shortest shift: "9-5" is
//   09:00-17:00, "11-1" 11:00-13:00, "22-6" 22:00-06:00, "11-7am" 23:00-07:00.
//   When both are, the start is read as written (1-11 morning, 12 noon) and
//   the end as above.
// - An end at or before the start means the next day.

export interface ParsedShift {
  /** "HH:MM", 24-hour. */
  start: string;
  end: string;
  /** Ends the next day. */
  overnight: boolean;
  /** Length in minutes, before breaks. */
  minutes: number;
}

export type ParseResult = ({ ok: true } & ParsedShift) | { ok: false; error: string };

interface Clock {
  /** Possible readings, minutes since midnight; two when am/pm is unknown. */
  options: number[];
}

const TIME = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(a|am|p|pm|a\.m\.|p\.m\.)?$/;

function readClock(raw: string): Clock | null {
  const m = TIME.exec(raw.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (minute > 59) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    return { options: [((hour % 12) + (m[3][0] === "p" ? 12 : 0)) * 60 + minute] };
  }
  if (hour > 24 || (hour === 24 && minute > 0)) return null;
  const twentyFour = hour > 12 || hour === 0 || (m[1].length === 2 && m[1][0] === "0");
  if (twentyFour) return { options: [(hour % 24) * 60 + minute] };
  // 1-11 → morning or evening; 12 → noon or midnight. As written first.
  const asWritten = hour * 60 + minute;
  return { options: [asWritten, (asWritten + 720) % 1440] };
}

/** Minutes from start to end, rolling past midnight; equal times count as 24h. */
const span = (start: number, end: number) => (end - start + 1440) % 1440 || 1440;
const shortest = (options: number[], key: (o: number) => number) =>
  options.reduce((best, o) => (key(o) < key(best) ? o : best));

export const fmtClock = (minutes: number) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

export function parseShift(input: string): ParseResult {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return { ok: false, error: "Type a shift, like 9-5 or 22:00-06:00." };
  const parts = text.split(/\s*(?:-|–|—|to)\s*/);
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: "Write it as start-end, like 9-5 or 9:30am-6pm." };
  }
  const a = readClock(parts[0]);
  const b = readClock(parts[1]);
  if (!a || !b) return { ok: false, error: `Couldn't read "${input.trim()}" as times.` };

  let start: number;
  let end: number;
  if (a.options.length === 2 && b.options.length === 1) {
    end = b.options[0];
    start = shortest(a.options, (s) => span(s, end));
  } else {
    start = a.options[0];
    end = shortest(b.options, (x) => span(start, x));
  }

  if (start === end) return { ok: false, error: "Start and end are the same time." };
  const overnight = end <= start;
  const minutes = overnight ? end + 1440 - start : end - start;
  if (minutes > 16 * 60) return { ok: false, error: "That shift is over 16 hours. Check the times." };
  return { ok: true, start: fmtClock(start), end: fmtClock(end), overnight, minutes };
}

/** "HH:MM" plus a Manila date → ISO timestamps; the end rolls to the next day when needed. */
export function shiftTimestamps(date: string, start: string, end: string) {
  const startsAt = new Date(`${date}T${start}:00+08:00`);
  let endsAt = new Date(`${date}T${end}:00+08:00`);
  if (endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 86_400_000);
  return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
}

/** 09:00 → "9am", 17:30 → "5:30pm": compact labels for the schedule grid. */
export function shortClock(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""}${suffix}`;
}
