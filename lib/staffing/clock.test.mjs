import { test } from "node:test";
import assert from "node:assert/strict";
import {
  autoCloseAt,
  breakMinutes,
  checkFences,
  clientIp,
  distanceMeters,
  ipAllowed,
  minutesEarly,
  minutesLate,
  nextManilaTime,
  noShows,
  readFences,
  shiftForPunch,
  workedHours,
} from "./clock.ts";

const at = (s) => Date.parse(s);

test("distance between two Manila points", () => {
  // Rockwell to Greenbelt is about 2.3 km.
  const d = distanceMeters({ lat: 14.5649, lng: 121.0365 }, { lat: 14.5527, lng: 121.0214 });
  assert.ok(d > 2000 && d < 2300, String(d));
  assert.equal(distanceMeters({ lat: 1, lng: 1 }, { lat: 1, lng: 1 }), 0);
});

test("fences: anywhere without fences, inside, outside, the shift's own unit", () => {
  const fences = readFences([
    { propertyId: "u1", lat: 14.5649, lng: 121.0365, radius_m: 150 },
    { propertyId: "u2", lat: 14.5527, lng: 121.0214, radius_m: 150 },
    { lat: "bad" },
  ]);
  assert.equal(fences.length, 2);
  assert.deepEqual(checkFences([], null), { ok: true, fence: null });
  assert.equal(checkFences(fences, null).reason, "no_location");
  assert.equal(checkFences(fences, { lat: 14.565, lng: 121.0366 }).ok, true);
  const far = checkFences(fences, { lat: 14.6, lng: 121.1 });
  assert.equal(far.ok, false);
  assert.equal(far.reason, "too_far");
  assert.ok(far.nearest.meters > 5000);
  // At u2 but the shift is at u1: refused, and the nearest is u1's fence.
  const wrong = checkFences(fences, { lat: 14.5527, lng: 121.0214 }, "u1");
  assert.equal(wrong.ok, false);
  assert.equal(wrong.nearest.fence.propertyId, "u1");
  // A unit with no fence of its own falls back to any fence.
  assert.equal(checkFences(fences, { lat: 14.5527, lng: 121.0214 }, "u9").ok, true);
});

test("IP allow-list: exact, CIDR, IPv6, mapped, empty", () => {
  assert.equal(ipAllowed("1.2.3.4", []), true);
  assert.equal(ipAllowed(null, ["1.2.3.4"]), false);
  assert.equal(ipAllowed("203.0.113.7", ["203.0.113.7"]), true);
  assert.equal(ipAllowed("203.0.113.8", ["203.0.113.7"]), false);
  assert.equal(ipAllowed("198.51.100.200", ["198.51.100.0/24"]), true);
  assert.equal(ipAllowed("198.51.101.1", ["198.51.100.0/24"]), false);
  assert.equal(ipAllowed("10.9.8.7", ["0.0.0.0/0"]), true);
  assert.equal(ipAllowed("::ffff:203.0.113.7", ["203.0.113.7"]), true);
  assert.equal(ipAllowed("2001:db8::1", ["2001:db8::/32"]), true);
  assert.equal(ipAllowed("2001:db9::1", ["2001:db8::/32"]), false);
  assert.equal(ipAllowed("2001:db8:0:0:0:0:0:1", ["2001:db8::1"]), true);
  assert.equal(ipAllowed("not-an-ip", ["203.0.113.7"]), false);
  const h = (o) => ({ get: (k) => o[k] ?? null });
  assert.equal(clientIp(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })), "203.0.113.7");
  assert.equal(clientIp(h({ "x-real-ip": "::ffff:1.2.3.4" })), "1.2.3.4");
  assert.equal(clientIp(h({})), null);
});

test("which shift a clock-in belongs to", () => {
  const shifts = [
    { id: "a", startsAt: "2027-01-04T01:00:00Z", endsAt: "2027-01-04T09:00:00Z" }, // 9-5 Manila
    { id: "b", startsAt: "2027-01-04T10:00:00Z", endsAt: "2027-01-04T14:00:00Z" }, // 6-10pm
  ];
  assert.equal(shiftForPunch(shifts, at("2027-01-04T00:58:00Z"))?.id, "a");
  assert.equal(shiftForPunch(shifts, at("2027-01-03T23:30:00Z"))?.id, "a", "within the 2-hour early window");
  assert.equal(shiftForPunch(shifts, at("2027-01-03T22:30:00Z")), null, "too early");
  // 4:30pm Manila: inside a, and within b's early window; a's start is further, b is nearer.
  assert.equal(shiftForPunch(shifts, at("2027-01-04T08:30:00Z"))?.id, "b");
  assert.equal(shiftForPunch(shifts, at("2027-01-04T08:30:00Z"), new Set(["b"]))?.id, "a");
  assert.equal(shiftForPunch(shifts, at("2027-01-04T15:00:00Z")), null, "after both");
});

test("late and early", () => {
  const start = "2027-01-04T01:00:00Z";
  assert.equal(minutesLate(start, at("2027-01-04T01:05:00Z"), 5), 0, "inside the grace");
  assert.equal(minutesLate(start, at("2027-01-04T01:06:00Z"), 5), 6);
  assert.equal(minutesLate(start, at("2027-01-04T00:30:00Z"), 5), 0);
  assert.equal(minutesEarly(start, at("2027-01-04T00:50:00Z")), 0);
  assert.equal(minutesEarly(start, at("2027-01-04T00:30:00Z")), 30);
});

test("breaks and hours", () => {
  const breaks = [
    { startedAt: "2027-01-04T04:00:00Z", endedAt: "2027-01-04T04:30:00Z" },
    { startedAt: "2027-01-04T06:00:00Z", endedAt: "2027-01-04T06:15:00Z", paid: true },
    { startedAt: "2027-01-04T07:00:00Z", endedAt: null },
  ];
  assert.equal(breakMinutes(breaks, at("2027-01-04T07:20:00Z")), 50);
  assert.equal(workedHours("2027-01-04T01:00:00Z", "2027-01-04T09:00:00Z", 60, 0), 7);
  assert.equal(workedHours("2027-01-04T01:00:00Z", null, 0, at("2027-01-04T02:30:00Z")), 1.5);
});

test("auto clock-out time", () => {
  // 23:30 Manila is 15:30 UTC.
  assert.equal(nextManilaTime(at("2027-01-04T01:00:00Z"), "23:30"), at("2027-01-04T15:30:00Z"));
  assert.equal(nextManilaTime(at("2027-01-04T15:45:00Z"), "23:30"), at("2027-01-05T15:30:00Z"), "after today's time: tomorrow");
  // Owner's time wins when it comes first.
  assert.equal(autoCloseAt("2027-01-04T01:00:00Z", "2027-01-04T13:00:00Z", "18:00"), at("2027-01-04T10:00:00Z"));
  // Shift end + 4 hours.
  assert.equal(autoCloseAt("2027-01-04T01:00:00Z", "2027-01-04T09:00:00Z", null), at("2027-01-04T13:00:00Z"));
  // Neither: 16 hours.
  assert.equal(autoCloseAt("2027-01-04T01:00:00Z", null, null), at("2027-01-04T17:00:00Z"));
  // A night shift clocked in at 21:50 Manila with a 23:30 auto time closes at 23:30.
  assert.equal(autoCloseAt("2027-01-04T13:50:00Z", "2027-01-04T22:00:00Z", "23:30:00"), at("2027-01-04T15:30:00Z"));
});

test("no-shows", () => {
  const shifts = [
    { id: "a", employeeId: "ana", startsAt: "2027-01-04T01:00:00Z", endsAt: "2027-01-04T09:00:00Z" },
    { id: "b", employeeId: "ben", startsAt: "2027-01-04T01:00:00Z", endsAt: "2027-01-04T09:00:00Z" },
    { id: "c", employeeId: "rosa", startsAt: "2027-01-04T01:00:00Z", endsAt: "2027-01-04T09:00:00Z" },
    { id: "d", employeeId: null, startsAt: "2027-01-04T01:00:00Z", endsAt: "2027-01-04T09:00:00Z" },
    { id: "e", employeeId: "ana", startsAt: "2027-01-04T01:10:00Z", endsAt: "2027-01-04T02:00:00Z" },
  ];
  const entries = [
    { employeeId: "ana", shiftId: "a", clockIn: "2027-01-04T00:58:00Z" },
    { employeeId: "ben", shiftId: null, clockIn: "2027-01-04T01:20:00Z" },
  ];
  const now = at("2027-01-04T01:20:00Z");
  // Ana's 'e' is covered by her clock-in for 'a'; open shifts never count; only Rosa is missing.
  assert.deepEqual(noShows(shifts, entries, now).map((s) => s.id), ["c"]);
  assert.deepEqual(noShows(shifts, entries, at("2027-01-04T01:10:00Z")).map((s) => s.id), [], "not yet 15 minutes");
  assert.deepEqual(noShows(shifts, entries, at("2027-01-05T01:20:00Z")).map((s) => s.id), [], "too long ago");
});
