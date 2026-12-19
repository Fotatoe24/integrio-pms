// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseShift, shiftTimestamps, shortClock } from "./parseShift.ts";

const ok = (input, start, end, overnight = false) => {
  const r = parseShift(input);
  assert.equal(r.ok, true, `${input}: ${r.error}`);
  assert.deepEqual([r.start, r.end, r.overnight], [start, end, overnight], input);
};
const bad = (input, pattern) => {
  const r = parseShift(input);
  assert.equal(r.ok, false, input);
  if (pattern) assert.match(r.error, pattern);
};

test("plain hours read as a day shift", () => {
  ok("9-5", "09:00", "17:00");
  ok("8-12", "08:00", "12:00");
  ok("11-1", "11:00", "13:00");
  ok("7-3", "07:00", "15:00");
  ok("12-8", "12:00", "20:00");
  ok("9-9", "09:00", "21:00");
  ok("9 - 5", "09:00", "17:00");
  ok("9 to 5", "09:00", "17:00");
  ok("9–5", "09:00", "17:00");
});

test("am/pm as written", () => {
  ok("9a-5p", "09:00", "17:00");
  ok("9am-5pm", "09:00", "17:00");
  ok("9:00am-5:00pm", "09:00", "17:00");
  ok("9:30 AM - 6 PM", "09:30", "18:00");
  ok("12p-8p", "12:00", "20:00");
  ok("6a.m.-2p.m.", "06:00", "14:00");
});

test("one side with am/pm decides the other", () => {
  ok("9-5pm", "09:00", "17:00");
  ok("11-7am", "23:00", "07:00", true);
  ok("9am-5", "09:00", "17:00");
  ok("9pm-5", "21:00", "05:00", true);
});

test("24-hour times", () => {
  ok("22:00-06:00", "22:00", "06:00", true);
  ok("08:00-17:00", "08:00", "17:00");
  ok("06:00-14:00", "06:00", "14:00");
  ok("13-21", "13:00", "21:00");
  ok("9-17", "09:00", "17:00");
  ok("22-6", "22:00", "06:00", true);
  ok("0-8", "00:00", "08:00");
  ok("16:30-24:00", "16:30", "00:00", true);
  ok("9.30-17.30", "09:30", "17:30");
});

test("overnight shifts", () => {
  ok("11p-7a", "23:00", "07:00", true);
  ok("10pm-6am", "22:00", "06:00", true);
  const r = parseShift("22:00-06:00");
  assert.equal(r.minutes, 480);
});

test("length", () => {
  assert.equal(parseShift("9-5").minutes, 480);
  assert.equal(parseShift("9:15-9:45").minutes, 30);
});

test("rejects nonsense", () => {
  bad("", /Type a shift/);
  bad("9", /start-end/);
  bad("9-", /start-end/);
  bad("9-5-6", /start-end/);
  bad("morning", /start-end/);
  bad("25-26", /Couldn't read/);
  bad("9:75-5", /Couldn't read/);
  bad("13pm-5", /Couldn't read/);
  bad("9am-9am", /same time/);
  bad("06:00-04:00", /over 16 hours/);
});

test("timestamps are Manila time and roll overnight", () => {
  assert.deepEqual(shiftTimestamps("2026-12-19", "09:00", "17:00"), {
    startsAt: "2026-12-19T01:00:00.000Z",
    endsAt: "2026-12-19T09:00:00.000Z",
  });
  assert.deepEqual(shiftTimestamps("2026-12-31", "22:00", "06:00"), {
    startsAt: "2026-12-31T14:00:00.000Z",
    endsAt: "2026-12-31T22:00:00.000Z",
  });
});

test("short labels", () => {
  assert.equal(shortClock("09:00"), "9am");
  assert.equal(shortClock("17:30"), "5:30pm");
  assert.equal(shortClock("00:00"), "12am");
  assert.equal(shortClock("12:00"), "12pm");
});
