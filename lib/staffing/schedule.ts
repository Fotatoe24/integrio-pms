// Schedule rules for staffing, shared by the schedule API and the grid.
// Pure and dependency-free (tested with `npm test`).
//
// A shift breaks a rule when, for the same person:
// - it overlaps another of their shifts;
// - their hours that Manila day (the shift's date) go past the daily cap;
// - their hours that week (Monday to Sunday) go past the weekly cap;
// - the gap to their previous or next shift is under the minimum rest;
// - it falls on one of their rest days.
// Cancelled shifts and open shifts (no one assigned) are never checked.
// Breaks are unpaid and don't count towards the caps.

export interface ScheduleShift {
  id: string;
  employeeId: string | null;
  date: string; // Manila "YYYY-MM-DD" the shift starts
  startsAt: string; // ISO
  endsAt: string; // ISO
  breakMinutes: number;
  status: string; // DRAFT | PUBLISHED | CANCELLED
}

export interface ScheduleLimits {
  dailyHourCap: number;
  weeklyHourCap: number;
  minRestHours: number;
}

const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "YYYY-MM-DD" plus n days. */
export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(d.getTime() + n * DAY).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD". */
export function weekday(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The Monday on or before a date: schedules run Monday to Sunday. */
export function weekStart(date: string) {
  return addDays(date, -((weekday(date) + 6) % 7));
}

/** The seven dates of the week starting on `monday`. */
export function weekDates(monday: string) {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Paid minutes of a shift: its length less the break, never below zero. */
export function paidMinutes(s: Pick<ScheduleShift, "startsAt" | "endsAt" | "breakMinutes">) {
  const length = (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 60_000;
  return Math.max(0, Math.round(length - (s.breakMinutes || 0)));
}

const fmtHours = (minutes: number) => {
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h} ${h === 1 ? "hour" : "hours"}`;
};

/**
 * What's wrong with each shift, by shift id (only shifts with a problem
 * appear). `restDays` gives each employee's rest days (0 = Sunday).
 */
export function scheduleWarnings(
  shifts: ScheduleShift[],
  limits: ScheduleLimits,
  restDays: Record<string, number[]> = {}
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (id: string, msg: string) => {
    const list = out.get(id) ?? [];
    if (!list.includes(msg)) list.push(msg);
    out.set(id, list);
  };

  const byPerson = new Map<string, ScheduleShift[]>();
  for (const s of shifts) {
    if (!s.employeeId || s.status === "CANCELLED") continue;
    const list = byPerson.get(s.employeeId) ?? [];
    list.push(s);
    byPerson.set(s.employeeId, list);
  }

  for (const [employeeId, list] of byPerson) {
    list.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

    // Overlaps and rest between consecutive shifts.
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const gap = Date.parse(b.startsAt) - Date.parse(a.endsAt);
        if (gap < 0) {
          add(a.id, "Overlaps another shift.");
          add(b.id, "Overlaps another shift.");
          continue;
        }
        // Only the next shift that doesn't overlap counts for rest.
        if (gap < limits.minRestHours * 3_600_000) {
          const msg = `Less than ${limits.minRestHours} hours' rest between shifts.`;
          add(a.id, msg);
          add(b.id, msg);
        }
        break;
      }
    }

    // Daily and weekly caps.
    const perDay = new Map<string, number>();
    const perWeek = new Map<string, number>();
    for (const s of list) {
      const m = paidMinutes(s);
      perDay.set(s.date, (perDay.get(s.date) ?? 0) + m);
      const wk = weekStart(s.date);
      perWeek.set(wk, (perWeek.get(wk) ?? 0) + m);
    }
    for (const s of list) {
      const day = perDay.get(s.date) ?? 0;
      if (day > limits.dailyHourCap * 60) add(s.id, `${fmtHours(day)} that day, over the ${limits.dailyHourCap}-hour daily cap.`);
      const week = perWeek.get(weekStart(s.date)) ?? 0;
      if (week > limits.weeklyHourCap * 60) add(s.id, `${fmtHours(week)} that week, over the ${limits.weeklyHourCap}-hour weekly cap.`);
      if ((restDays[employeeId] ?? []).includes(weekday(s.date))) add(s.id, `${WEEKDAYS[weekday(s.date)]} is a rest day for them.`);
    }
  }
  return out;
}

/** Paid hours per employee over the given shifts (cancelled and open ones left out). */
export function hoursByEmployee(shifts: ScheduleShift[]) {
  const out: Record<string, number> = {};
  for (const s of shifts) {
    if (!s.employeeId || s.status === "CANCELLED") continue;
    out[s.employeeId] = (out[s.employeeId] ?? 0) + paidMinutes(s) / 60;
  }
  for (const k of Object.keys(out)) out[k] = Math.round(out[k] * 100) / 100;
  return out;
}
