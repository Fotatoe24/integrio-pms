// Core-functions audit (2026-12-28): bookings clash rule, un-cancel, payments
// saved from the booking form, login email case, overview refunds, iCal export
// dates and headers, housekeeping schedule dates. Run with the app's TZ=UTC.
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const MOCK = "http://localhost:54321";
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tok = (p) =>
  new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
const owner = await tok({ id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" });
const hk = await tok({ id: "u-hk", name: "Rosa", email: "rosa@example.com", role: "housekeeping" });
async function call(method, url, body, cookie = owner, raw = false) {
  const h = { "content-type": "application/json", cookie: `auth-token=${cookie}` };
  const r = await fetch(BASE + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  if (raw) return r;
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
const fx = async (t) => (await (await fetch(`${MOCK}/__fixtures/${t}`)).json());
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const DAY = "Day (Short) 8AM-8PM", NIGHT = "Night (Short) 9PM-7AM", LONG = "Day (Long) 2PM-11AM";
const book = (guestName, checkIn, checkOut, stayType, extra = {}) =>
  call("POST", "/api/bookings", { booking: { propertyId: "p2", guestName, checkIn, checkOut, stayType, status: "CONFIRMED", totalFee: 1500, ...extra.booking }, payments: extra.payments });

// ── Clash rule ──
const d1 = await book("Day One", at("2027-03-10", "08:00"), at("2027-03-10", "20:00"), DAY);
check("day stay books", d1.status === 200, JSON.stringify(d1.json));
const d2 = await book("Day Two", at("2027-03-10", "08:00"), at("2027-03-10", "20:00"), DAY);
check("second day stay on the same slot is refused", d2.status === 409, `${d2.status} ${d2.json?.error}`);
const n1 = await book("Night One", at("2027-03-10", "21:00"), at("2027-03-11", "07:00"), NIGHT);
check("night stay after the day stay books", n1.status === 200, JSON.stringify(n1.json));
const l1 = await book("Long One", at("2027-03-10", "14:00"), at("2027-03-11", "11:00"), LONG);
check("long stay over them is refused", l1.status === 409, String(l1.status));
const av = await call("POST", "/api/bookings/availability", { propertyId: "p2", checkIn: at("2027-03-10", "08:00"), checkOut: at("2027-03-10", "20:00"), stayType: DAY });
check("availability agrees: day slot taken", av.json?.available === false, JSON.stringify(av.json).slice(0, 120));
const air = await book("Airbnb Guest", at("2027-03-15", "14:00"), at("2027-03-17", "11:00"), null);
check("stay with no type books", air.status === 200);
const overAir = await book("Night Over", at("2027-03-15", "21:00"), at("2027-03-16", "07:00"), NIGHT);
check("night stay over an untyped (Airbnb) stay is refused", overAir.status === 409, String(overAir.status));
const zero = await book("Zero", at("2027-03-20", "08:00"), at("2027-03-20", "08:00"), DAY);
check("zero-length stay is refused", zero.status === 400, `${zero.status} ${zero.json?.error}`);

// ── Un-cancel ──
const c1 = await book("Cancel Me", at("2027-03-22", "08:00"), at("2027-03-22", "20:00"), DAY);
check("cancel: booked", c1.status === 200);
check("cancel: cancelled", (await call("PATCH", "/api/bookings", { id: c1.json?.id, status: "CANCELLED" })).status === 200);
const c2 = await book("Took The Slot", at("2027-03-22", "08:00"), at("2027-03-22", "20:00"), DAY);
check("cancel: slot rebooked", c2.status === 200);
const back = await call("PATCH", "/api/bookings", { id: c1.json?.id, status: "CONFIRMED" });
check("un-cancelling into a taken slot is refused", back.status === 409, `${back.status} ${back.json?.error}`);
check("…and the booking stays cancelled", (await fx("Booking")).find((b) => b.id === c1.json?.id)?.status === "CANCELLED");
check("cancelling and un-cancelling a free one still works", (await call("PATCH", "/api/bookings", { id: c2.json?.id, status: "CANCELLED" })).status === 200 && (await call("PATCH", "/api/bookings", { id: c2.json?.id, status: "CONFIRMED" })).status === 200);

// ── Payments from the booking form ──
const pb = await book("Payer", at("2027-04-01", "08:00"), at("2027-04-01", "20:00"), DAY, { payments: [{ type: "DOWNPAYMENT", amount: 500, paidAt: "2027-03-01" }] });
const pid = pb.json?.id;
const pays = async () => (await fx("Payment")).filter((p) => p.bookingId === pid);
check("payment saved with a new booking", (await pays()).some((p) => p.type === "DOWNPAYMENT" && p.amount === 500 && p.status === "PAID"));
const bk = (await fx("Booking")).find((b) => b.id === pid);
const editBody = (payments) => ({ id: pid, booking: { ...bk, Payment: undefined, Property: undefined }, payments });
const e1 = await call("PATCH", "/api/bookings", editBody([{ type: "DOWNPAYMENT", amount: 0 }, { type: "FULL", amount: 0 }, { type: "ADDITIONAL", amount: 0 }]));
check("edit: clearing the down payment removes it", e1.status === 200 && !(await pays()).some((p) => p.type === "DOWNPAYMENT"), JSON.stringify(await pays()));
const pend = await call("POST", "/api/payments", { bookingId: pid, type: "FULL", amount: 1000, status: "PENDING" });
check("financials: pending payment added", pend.status === 200);
const e2 = await call("PATCH", "/api/bookings", editBody([{ type: "DOWNPAYMENT", amount: 0 }, { type: "FULL", amount: 0 }, { type: "ADDITIONAL", amount: 0 }]));
const pendingNow = (await pays()).find((p) => p.id === pend.json?.payment?.id);
check("edit: a pending payment is left alone (not marked paid, not removed)", e2.status === 200 && pendingNow?.status === "PENDING" && !pendingNow?.paidAt, JSON.stringify(pendingNow));
const e3 = await call("PATCH", "/api/bookings", editBody([{ type: "FULL", amount: 1500, paidAt: "2027-03-02" }]));
const fulls = (await pays()).filter((p) => p.type === "FULL");
check("edit: a paid full payment is added beside the pending one", e3.status === 200 && fulls.length === 2 && fulls.some((p) => p.status === "PAID" && p.amount === 1500) && fulls.some((p) => p.status === "PENDING"), JSON.stringify(fulls));
await call("PATCH", "/api/bookings", editBody([{ type: "FULL", amount: 1200, paidAt: "2027-03-02" }]));
const fulls2 = (await pays()).filter((p) => p.type === "FULL");
check("edit: changing it updates the paid one, not the pending one", fulls2.some((p) => p.status === "PAID" && p.amount === 1200) && fulls2.some((p) => p.status === "PENDING" && p.amount === 1000), JSON.stringify(fulls2));

// ── Login with a mixed-case email on file ──
await fetch(`${MOCK}/rest/v1/User`, {
  method: "POST", headers: { "content-type": "application/json", Prefer: "return=representation" },
  body: JSON.stringify({ id: "u-mixed", name: "Mixed Case", email: "Mixed.Case@Example.com", role: "booker", status: "active", owner_id: "owner-1", password: "$2b$04$ZRzqXMn684IKTMa.rordN.fgIvOJ0O.UpvDCqZapVX.P7QB7fgD4S" }),
});
const li = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ email: "mixed.case@example.com", password: "Mixed-Pass-123" }) });
check("login works for a mixed-case email on file", li.status === 200, String(li.status));
const li2 = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ email: "mixed_case@example.com", password: "Mixed-Pass-123" }) });
check("login: _ is not a wildcard", li2.status === 401, String(li2.status));

// ── Overview revenue counts refunds as money out ──
const ov1 = (await call("GET", "/api/dashboard/overview")).json?.revenue;
const rf = await call("POST", "/api/payments", { bookingId: pid, type: "REFUND", amount: 300, status: "PAID", paidAt: "2027-03-03" });
const ov2 = (await call("GET", "/api/dashboard/overview")).json?.revenue;
check("overview revenue drops by a refund", rf.status === 200 && ov2 === ov1 - 300, `${ov1} → ${ov2}`);

// ── iCal export (server clock in UTC) ──
const ics = await (await call("GET", "/api/ical/tok2", undefined, owner, true)).text();
const ev = (s, e) => ics.includes(`DTSTART;VALUE=DATE:${s}\r\nDTEND;VALUE=DATE:${e}`);
check("ical: a day stay blocks its date", ev("20270310", "20270311"), ics.match(/DTSTART[^\r]*20270310[^]*?DTEND[^\r]*/)?.[0]);
check("ical: a 7 AM checkout ends on the Manila date", ev("20270315", "20270317"));
check("ical: cancelled stays left out", !ics.includes(`UID:${c1.json?.id}@`));
await call("PATCH", "/api/properties", { id: "p2", name: "Garden’s Studio 🌿", address: "8 Mabini St, Tagaytay" });
const named = await call("GET", "/api/ical/tok2", undefined, owner, true);
check("ical: a unit name with ’ and emoji still serves", named.status === 200 && /filename\*=UTF-8''/.test(named.headers.get("content-disposition") ?? ""), `${named.status} ${named.headers.get("content-disposition")}`);
await call("PATCH", "/api/properties", { id: "p2", name: "Garden Studio", address: "8 Mabini St, Tagaytay" });

// ── Housekeeping schedule (Manila days) ──
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
const dayBefore = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const morning = await call("POST", "/api/bookings", { booking: { propertyId: "p3", guestName: "Early Leaver", checkIn: at(dayBefore, "21:00"), checkOut: at(today, "07:00"), stayType: NIGHT, status: "CHECKED_IN", totalFee: 1199 } });
check("hk: night stay ending 7 AM today saved", morning.status === 200, JSON.stringify(morning.json));
const sched = await call("GET", "/api/housekeeping/schedule?days=1", undefined, hk);
const row = sched.json?.checkouts?.find((c) => c.id === morning.json?.id);
check("hk: 7 AM checkout listed as today", sched.status === 200 && row?.isToday === true && row?.date === today, JSON.stringify(row && { date: row.date, isToday: row.isToday }));
const bogus = await call("GET", "/api/housekeeping/schedule?days=abc", undefined, hk);
check("hk: a bad days value doesn't break it", bogus.status === 200);

console.log(results.join("\n"));
