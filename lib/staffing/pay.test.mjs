// Run with `npm test`. Dates: 2027-01-03 is a Sunday, 2027-01-04 a Monday,
// 2027-04-09 (Araw ng Kagitingan) a Friday.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computePay, DEFAULT_PH_RULES, readRule, readOverride, hourlyRate } from "./pay.ts";
import { phHolidays, easter } from "./holidays.ts";

const RULES = DEFAULT_PH_RULES.map((r, i) => ({ ...r, id: "r" + i }));
const SETTINGS = { otDailyHours: 8, monthlyDivisorDays: 261 };
const HOURLY = { id: "e1", payType: "HOURLY", baseRate: 100, restDays: [0] };
const at = (date, time) => `${date}T${time}:00+08:00`;
let n = 0;
const entry = (date, from, to, extra = {}) => {
  const end = to <= from ? at(nextDay(date), to) : at(date, to);
  return { id: "t" + ++n, start: at(date, from), end, ...extra };
};
const nextDay = (d) => new Date(Date.parse(d + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
const pay = (entries, opts = {}) =>
  computePay({
    employee: opts.employee ?? HOURLY,
    entries,
    rules: opts.rules ?? RULES,
    holidays: opts.holidays ?? phHolidays(2027),
    settings: SETTINGS,
    leaveHours: opts.leaveHours,
    salaryShare: opts.salaryShare,
  });

test("regular day", () => {
  const r = pay([entry("2027-01-04", "09:00", "17:00")]);
  assert.equal(r.gross, 800);
  assert.equal(r.hours.regular, 8);
  assert.equal(r.hours.overtime, 0);
  assert.equal(r.daysWorked, 1);
});

test("unpaid break is deducted", () => {
  const r = pay([entry("2027-01-04", "09:00", "18:00", { breakMinutes: 60 })]);
  assert.equal(r.hours.worked, 8);
  assert.equal(r.gross, 800);
});

test("overtime beyond 8 hours at +25%", () => {
  const r = pay([entry("2027-01-04", "08:00", "18:00")]);
  assert.equal(r.hours.overtime, 2);
  assert.equal(r.gross, 800 + 2 * 125);
});

test("overtime counts across entries of the same workday", () => {
  const r = pay([entry("2027-01-04", "06:00", "10:00"), entry("2027-01-04", "13:00", "19:00")]);
  assert.equal(r.hours.overtime, 2);
  assert.equal(r.gross, 1050);
});

test("night differential +10% from 22:00, overnight stays one workday", () => {
  const r = pay([entry("2027-01-04", "18:00", "02:00")]);
  assert.equal(r.hours.night, 4);
  assert.equal(r.hours.overtime, 0);
  assert.equal(r.gross, 4 * 100 + 4 * 110);
  assert.equal(r.daysWorked, 1);
});

test("rest day +30%", () => {
  const r = pay([entry("2027-01-03", "09:00", "17:00")]);
  assert.equal(r.hours.restDay, 8);
  assert.equal(r.gross, 1040);
});

test("regular holiday 200%, overtime on it +30%", () => {
  assert.equal(pay([entry("2027-04-09", "09:00", "17:00")]).gross, 1600);
  const r = pay([entry("2027-04-09", "09:00", "19:00")]);
  assert.equal(r.hours.holiday, 10);
  assert.equal(r.gross, 1600 + 2 * 260);
});

test("regular holiday on a rest day 260%", () => {
  const holidays = [{ date: "2027-01-03", type: "REGULAR", name: "Test" }];
  assert.equal(pay([entry("2027-01-03", "09:00", "17:00")], { holidays }).gross, 2080);
});

test("special day 130%, on a rest day 150% (not 169%)", () => {
  const holidays = [
    { date: "2027-01-03", type: "SPECIAL", name: "Sun special" },
    { date: "2027-01-04", type: "SPECIAL", name: "Mon special" },
  ];
  assert.equal(pay([entry("2027-01-04", "09:00", "17:00")], { holidays }).gross, 1040);
  assert.equal(pay([entry("2027-01-03", "09:00", "17:00")], { holidays }).gross, 1200);
});

test("holiday is by the minute's own date across midnight", () => {
  const r = pay([entry("2027-04-09", "22:00", "06:00")]);
  assert.equal(r.hours.holiday, 2);
  assert.equal(r.hours.night, 8);
  assert.equal(r.gross, 2 * 220 + 6 * 110);
});

test("per-shift overrides replace the rules", () => {
  assert.equal(pay([entry("2027-04-09", "09:00", "17:00", { override: { multiplier: 1.5 } })]).gross, 1200);
  assert.equal(pay([entry("2027-01-04", "09:00", "17:00", { override: { rate: 150 } })]).gross, 1200);
  const t = pay([entry("2027-01-04", "09:00", "19:00", { override: { total: 800 } })]);
  assert.equal(t.gross, 800);
  assert.equal(t.hours.worked, 10);
  assert.equal(t.lines[0].label, "Fixed amount for the shift");
});

test("fixed rate for a unit, multipliers still apply", () => {
  const rules = [...RULES, { id: "p", name: "Unit 1558", kind: "PROPERTY", config: { propertyIds: ["p1"] }, mode: "FIXED_RATE", value: 120, priority: 0 }];
  assert.equal(pay([entry("2027-01-04", "09:00", "17:00", { propertyId: "p1" })], { rules }).gross, 960);
  assert.equal(pay([entry("2027-01-04", "09:00", "17:00", { propertyId: "p2" })], { rules }).gross, 800);
  assert.equal(pay([entry("2027-04-09", "09:00", "17:00", { propertyId: "p1" })], { rules }).gross, 1920);
});

test("custom weekday rule: Sunday × 2", () => {
  const rules = [{ id: "s", name: "Sunday", kind: "WEEKDAY", config: { weekdays: [0] }, mode: "MULTIPLIER", value: 2, priority: 0 }];
  const employee = { ...HOURLY, restDays: [] };
  assert.equal(pay([entry("2027-01-03", "09:00", "17:00")], { rules, employee }).gross, 1600);
  assert.equal(pay([entry("2027-01-04", "09:00", "17:00")], { rules, employee }).gross, 800);
});

test("inactive rules are ignored; higher priority wins within a kind", () => {
  const rules = [
    { id: "a", name: "OT", kind: "OVERTIME", config: {}, mode: "MULTIPLIER", value: 1.25, priority: 0 },
    { id: "b", name: "OT off", kind: "OVERTIME", config: {}, mode: "MULTIPLIER", value: 3, priority: 5, isActive: false },
    { id: "c", name: "OT boss", kind: "OVERTIME", config: {}, mode: "MULTIPLIER", value: 1.5, priority: 1 },
  ];
  assert.equal(pay([entry("2027-01-04", "08:00", "18:00")], { rules }).gross, 800 + 2 * 150);
});

test("daily rate: day rate per workday plus premiums", () => {
  const employee = { id: "d", payType: "DAILY", baseRate: 800, restDays: [0] };
  const r = pay([entry("2027-01-04", "09:00", "17:00"), entry("2027-01-05", "08:00", "18:00")], { employee });
  assert.equal(r.hourly, 100);
  assert.equal(r.gross, 1600 + 250);
  assert.equal(r.lines[0].label, "Day rate × 2");
  // A holiday pays the same as an hourly worker on the same rate.
  assert.equal(pay([entry("2027-04-09", "09:00", "17:00")], { employee }).gross, 1600);
  // A short day still gets the day rate.
  assert.equal(pay([entry("2027-01-04", "09:00", "13:00")], { employee }).gross, 800);
});

test("monthly salary: share of salary plus premiums", () => {
  const employee = { id: "m", payType: "MONTHLY", baseRate: 26100, restDays: [0] };
  assert.equal(hourlyRate(employee, SETTINGS), 150);
  const r = pay([entry("2027-01-04", "08:00", "18:00")], { employee, salaryShare: 0.5 });
  assert.equal(r.gross, 13050 + 2 * 187.5);
  assert.equal(pay([], { employee, salaryShare: 0.5, leaveHours: 8 }).gross, 13050);
});

test("paid leave at the hourly rate", () => {
  const r = pay([], { leaveHours: 8 });
  assert.equal(r.gross, 800);
  assert.equal(r.hours.leave, 8);
});

test("bad entries are skipped, empty input pays nothing", () => {
  assert.equal(pay([]).gross, 0);
  assert.equal(pay([{ id: "x", start: "nope", end: "nope" }]).gross, 0);
  assert.equal(pay([{ id: "y", start: at("2027-01-04", "10:00"), end: at("2027-01-04", "09:00") }]).gross, 0);
});

test("breakdown lines add up to gross", () => {
  const r = pay([entry("2027-04-09", "20:00", "08:00"), entry("2027-01-03", "09:00", "19:00", { breakMinutes: 45 })]);
  const sum = Math.round(r.lines.reduce((t, l) => t + l.amount, 0) * 100) / 100;
  assert.equal(sum, r.gross);
  assert.ok(r.lines.every((l) => l.label && l.amount >= 0));
});

test("readRule validates", () => {
  assert.match(readRule({ name: "", kind: "OVERTIME", mode: "MULTIPLIER", value: 1 }), /name/);
  assert.match(readRule({ name: "x", kind: "NOPE", mode: "MULTIPLIER", value: 1 }), /kind/);
  assert.match(readRule({ name: "x", kind: "WEEKDAY", mode: "MULTIPLIER", value: 2 }), /weekdays/);
  assert.match(readRule({ name: "x", kind: "TIME_OF_DAY", mode: "MULTIPLIER", value: 1.1, config: { from: "22", to: "6" } }), /HH:MM/);
  assert.match(readRule({ name: "x", kind: "OVERTIME", mode: "MULTIPLIER", value: 50 }), /between 0 and 10/);
  const ok = readRule({ name: " Sunday ", kind: "WEEKDAY", mode: "MULTIPLIER", value: "2", config: { weekdays: [0, 0, 9], junk: 1 } });
  assert.deepEqual(ok, { name: "Sunday", kind: "WEEKDAY", config: { weekdays: [0] }, mode: "MULTIPLIER", value: 2, priority: 0, isActive: true });
});

test("readOverride validates", () => {
  assert.equal(readOverride(null), null);
  assert.deepEqual(readOverride({ multiplier: "1.5" }), { multiplier: 1.5 });
  assert.deepEqual(readOverride({ total: 800 }), { total: 800 });
  assert.match(readOverride({ rate: 1, total: 2 }), /one of/);
  assert.match(readOverride({ rate: -1 }), /0 or more/);
  assert.match(readOverride({ multiplier: 20 }), /10 or less/);
  assert.match(readOverride({ bonus: 5 }), /one of/);
});

test("Philippine holidays", () => {
  assert.equal(easter(2025), "2025-04-20");
  assert.equal(easter(2026), "2026-04-05");
  assert.equal(easter(2027), "2027-03-28");
  const h = phHolidays(2027);
  const on = (d) => h.find((x) => x.date === d);
  assert.equal(on("2027-03-25").name, "Maundy Thursday");
  assert.equal(on("2027-03-26").type, "REGULAR");
  assert.equal(on("2027-03-27").type, "SPECIAL");
  assert.equal(on("2027-08-30").name, "National Heroes Day");
  assert.equal(on("2027-12-30").name, "Rizal Day");
  assert.equal(new Set(h.map((x) => x.date)).size, h.length);
  // 2028: Araw ng Kagitingan falls in Holy Week? (Easter 2028-04-16 → Good Friday 04-14.) One entry per date anyway.
  assert.ok(phHolidays(2028).every((x, i, a) => i === 0 || a[i - 1].date < x.date));
});
