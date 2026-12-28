import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, hoursByEmployee, paidMinutes, scheduleWarnings, weekDates, weekStart, weekday } from "./schedule.ts";

const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const shift = (id, employeeId, date, from, to, extra = {}) => {
  const startsAt = at(date, from);
  let endsAt = at(date, to);
  if (endsAt <= startsAt) endsAt = new Date(Date.parse(endsAt) + 86_400_000).toISOString();
  return { id, employeeId, date, startsAt, endsAt, breakMinutes: 0, status: "PUBLISHED", ...extra };
};
const LIMITS = { dailyHourCap: 12, weeklyHourCap: 48, minRestHours: 8 };

test("week helpers run Monday to Sunday", () => {
  assert.equal(weekday("2027-01-04"), 1); // Monday
  assert.equal(weekStart("2027-01-04"), "2027-01-04");
  assert.equal(weekStart("2027-01-10"), "2027-01-04"); // Sunday belongs to the week before it
  assert.equal(weekStart("2027-01-01"), "2026-12-28"); // across the year
  assert.deepEqual(weekDates("2026-12-28"), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
});

test("paid minutes leave out the break, overnight included", () => {
  assert.equal(paidMinutes(shift("a", "e", "2027-01-04", "09:00", "17:00", { breakMinutes: 60 })), 420);
  assert.equal(paidMinutes(shift("a", "e", "2027-01-04", "22:00", "06:00")), 480);
});

test("a clean week has no warnings", () => {
  const w = scheduleWarnings([shift("a", "e1", "2027-01-04", "09:00", "17:00"), shift("b", "e1", "2027-01-05", "09:00", "17:00")], LIMITS);
  assert.equal(w.size, 0);
});

test("overlapping shifts are both flagged", () => {
  const w = scheduleWarnings([shift("a", "e1", "2027-01-04", "09:00", "17:00"), shift("b", "e1", "2027-01-04", "16:00", "20:00")], LIMITS);
  assert.match(w.get("a")[0], /Overlaps/);
  assert.match(w.get("b")[0], /Overlaps/);
});

test("too little rest between shifts", () => {
  const w = scheduleWarnings([shift("a", "e1", "2027-01-04", "14:00", "23:00"), shift("b", "e1", "2027-01-05", "06:00", "14:00")], LIMITS);
  assert.ok(w.get("a").some((m) => /Less than 8 hours' rest/.test(m)));
  assert.ok(w.get("b").some((m) => /rest/.test(m)));
});

test("daily and weekly caps", () => {
  const day = scheduleWarnings([shift("a", "e1", "2027-01-04", "06:00", "14:00"), shift("b", "e1", "2027-01-04", "15:00", "21:00")], { ...LIMITS, minRestHours: 0 });
  assert.ok(day.get("a").some((m) => /14 hours that day, over the 12-hour daily cap/.test(m)));
  const week = scheduleWarnings(
    ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"].map((d, i) => shift("s" + i, "e1", d, "08:00", "18:00")),
    LIMITS
  );
  assert.ok(week.get("s4").some((m) => /50 hours that week, over the 48-hour weekly cap/.test(m)));
});

test("rest days, cancelled and open shifts", () => {
  const w = scheduleWarnings(
    [
      shift("sun", "e1", "2027-01-10", "09:00", "17:00"),
      shift("x", "e1", "2027-01-10", "10:00", "12:00", { status: "CANCELLED" }),
      shift("open", null, "2027-01-10", "10:00", "12:00"),
    ],
    LIMITS,
    { e1: [0] }
  );
  assert.deepEqual(w.get("sun"), ["Sunday is a rest day for them."]);
  assert.equal(w.has("x"), false);
  assert.equal(w.has("open"), false);
});

test("people are checked separately", () => {
  const w = scheduleWarnings([shift("a", "e1", "2027-01-04", "09:00", "17:00"), shift("b", "e2", "2027-01-04", "09:00", "17:00")], LIMITS);
  assert.equal(w.size, 0);
});

test("hours per employee", () => {
  const h = hoursByEmployee([
    shift("a", "e1", "2027-01-04", "09:00", "17:00", { breakMinutes: 30 }),
    shift("b", "e1", "2027-01-05", "22:00", "06:00"),
    shift("c", "e2", "2027-01-05", "09:00", "10:00", { status: "CANCELLED" }),
    shift("d", null, "2027-01-05", "09:00", "10:00"),
  ]);
  assert.deepEqual(h, { e1: 15.5 });
});
