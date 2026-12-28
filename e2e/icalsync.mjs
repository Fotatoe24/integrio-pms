// iCal import end to end: the app fetches a feed (through lib/ical-url.ts's real checks),
// imports it, re-syncs, follows date changes and cancellations, and reports errors.
// App started with NODE_OPTIONS=--import icalpre.mjs (routes the itest Airbnb URLs to :5556).
import http from "node:http";
import { SignJWT } from "jose";
import { chromium } from "playwright-core";
const BASE = "http://localhost:3917", MOCK = "http://localhost:54321";
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tok = (p) => new SignJWT(p).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
const owner = await tok({ id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" });
const other = await tok({ id: "owner-2", name: "Carla Owner", email: "carla@example.com", role: "owner" });

// ── Feed server ──
const feeds = {}; // path → { status, body, headers }
const server = http.createServer((req, res) => {
  const f = feeds[req.url] ?? { status: 404, body: "not found" };
  res.writeHead(f.status, { "Content-Type": "text/calendar; charset=utf-8", ...(f.headers ?? {}) }).end(f.body);
});
await new Promise((r) => server.listen(5556, "127.0.0.1", r));
const URL1 = "https://www.airbnb.com/calendar/ical/itest-1.ics";
const path = (u) => new URL(u).pathname;
const fold = (line) => { const out = []; for (let i = 0; i < line.length; i += 74) out.push((i ? " " : "") + line.slice(i, i + 74)); return out.join("\r\n"); };
const event = ({ uid, start, end, summary = "Reserved", desc = "" }) => [
  "BEGIN:VEVENT", `DTSTAMP:20261228T000000Z`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`,
  fold(`SUMMARY:${summary}`), fold(`UID:${uid}`), ...(desc ? [fold(`DESCRIPTION:${desc}`)] : []), "END:VEVENT",
].join("\r\n");
const cal = (...events) => ["BEGIN:VCALENDAR", "PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
const LONGUID = "1418fb94e984-6a7e1c2b3d4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d@airbnb.com";
const R1 = { uid: "r1-aaaa@airbnb.com", start: "20270610", end: "20270613", desc: "Reservation URL: https://www.airbnb.com/hosting/reservations/details/HMABCDEFGH\\nPhone Number (Last 4 Digits): 1234" };
const R2 = { uid: LONGUID, start: "20270620", end: "20270622" };
const BLK = { uid: "blk-1@airbnb.com", start: "20270701", end: "20270703", summary: "Airbnb (Not available)" };

async function sync(body, cookie = owner) {
  const r = await fetch(BASE + "/api/sync-ical", { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie: `auth-token=${cookie}` } : {}) }, body: JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
const fx = async (t) => (await (await fetch(`${MOCK}/__fixtures/${t}`)).json());
const airbnb = async (pid = "p2") => (await fx("Booking")).filter((b) => b.propertyId === pid && b.source === "AIRBNB" && b.externalUid);
const byUid = async (uid, pid = "p2") => (await airbnb(pid)).filter((b) => b.externalUid === uid);
const prop = async (id) => (await fx("Property")).find((p) => p.id === id);
const manila = (yyyymmdd, hh) => new Date(`${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}T${hh}:00:00+08:00`).toISOString();

// 1. First import.
feeds[path(URL1)] = { status: 200, body: cal(event(R1), event(R2), event(BLK)) };
const s1 = await sync({ propertyId: "p2", airbnbIcalUrl: URL1 });
check("first sync succeeds", s1.status === 200 && s1.json?.success, `${s1.status} ${JSON.stringify(s1.json)}`);
check("…imports the two stays and the block", s1.json?.imported === 3 && s1.json?.skipped === 0, JSON.stringify(s1.json));
const r1 = (await byUid(R1.uid))[0];
check("stay saved as a confirmed Airbnb booking", r1?.status === "CONFIRMED" && r1?.source === "AIRBNB" && r1?.guestName === "Reserved", JSON.stringify(r1)?.slice(0, 160));
check("…held from 2 PM check-in to 11 AM checkout, Manila time", r1?.checkIn === manila(R1.start, "14") && r1?.checkOut === manila(R1.end, "11"), `${r1?.checkIn} → ${r1?.checkOut}`);
check("a folded (long) UID is read whole", (await byUid(LONGUID)).length === 1, JSON.stringify((await airbnb()).map((b) => b.externalUid)));
const blk = (await byUid(BLK.uid))[0];
check("a 'Not available' block is kept but doesn't hold the unit", blk?.status === "CANCELLED" && blk?.guestName === "Blocked");
check("unit marked as synced", (await prop("p2"))?.lastSyncStatus === "success" && !!(await prop("p2"))?.lastSyncedAt);

// 2. Same feed again: nothing new, nothing doubled.
const s2 = await sync({ propertyId: "p2", airbnbIcalUrl: URL1 });
check("re-sync imports nothing new", s2.json?.imported === 0 && s2.json?.skipped === 3, JSON.stringify(s2.json));
check("…and makes no duplicates", (await airbnb()).length === 3, String((await airbnb()).length));

// 3. Guest moves their dates on Airbnb, another guest cancels.
const R1b = { ...R1, start: "20270611", end: "20270614" };
feeds[path(URL1)] = { status: 200, body: cal(event(R1b), event(BLK)) };
const s3 = await sync({ propertyId: "p2", airbnbIcalUrl: URL1 });
check("sync after changes succeeds", s3.status === 200, JSON.stringify(s3.json));
const r1b = (await byUid(R1.uid))[0];
check("moved stay gets its new dates", r1b?.checkIn === manila(R1b.start, "14") && r1b?.checkOut === manila(R1b.end, "11"), `${r1b?.checkIn} → ${r1b?.checkOut}`);
check("…still one booking for it", (await byUid(R1.uid)).length === 1);
const r2 = (await byUid(LONGUID))[0];
check("stay gone from the feed is cancelled", r2?.status === "CANCELLED", r2?.status);

// 4. Feed errors: reported, recorded, nothing cancelled.
feeds[path(URL1)] = { status: 404, body: "gone" };
const s4 = await sync({ propertyId: "p2", airbnbIcalUrl: URL1 });
check("a feed that answers 404 fails the sync", s4.status >= 400 && /404/.test(s4.json?.error ?? ""), `${s4.status} ${s4.json?.error}`);
check("…with a plain message (no 'Error:' prefix)", !/^Error:/.test(s4.json?.error ?? ""), s4.json?.error);
check("…and the unit shows the sync failed", (await prop("p2"))?.lastSyncStatus === "error", (await prop("p2"))?.lastSyncStatus);
feeds[path(URL1)] = { status: 200, body: "<html><body>Please sign in</body></html>", headers: { "Content-Type": "text/html" } };
const s5 = await sync({ propertyId: "p2", airbnbIcalUrl: URL1 });
check("a page that isn't a calendar fails the sync", s5.status >= 400, `${s5.status} ${s5.json?.error}`);
check("…and cancels nothing", (await byUid(R1.uid))[0]?.status === "CONFIRMED");

// 5. Link checks.
feeds["/calendar/ical/itest-redirect.ics"] = { status: 302, body: "", headers: { Location: "http://127.0.0.1:54321/rest/v1/User" } };
const s6 = await sync({ propertyId: "p2", airbnbIcalUrl: "https://www.airbnb.com/calendar/ical/itest-redirect.ics" });
check("a redirect to a private address is refused", s6.status >= 400 && !s6.json?.success, `${s6.status} ${s6.json?.error}`);
const s7 = await sync({ propertyId: "p2", airbnbIcalUrl: "http://localhost:54321/x.ics" });
check("a non-calendar link is refused up front", s7.status === 400, `${s7.status} ${s7.json?.error}`);
check("another account's unit can't be synced", (await sync({ propertyId: "p2", airbnbIcalUrl: URL1 }, other)).status === 404);
check("not signed in is refused", (await sync({ propertyId: "p2", airbnbIcalUrl: URL1 }, null)).status === 401);

// 5b. Staff decisions and stays under way are respected.
const r1id = (await byUid(R1.uid))[0]?.id;
const cancelR1 = await fetch(BASE + "/api/bookings", { method: "PATCH", headers: { "content-type": "application/json", cookie: `auth-token=${owner}` }, body: JSON.stringify({ id: r1id, status: "CANCELLED" }) });
check("staff cancel an imported stay here", cancelR1.status === 200);
const nowIso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
await fetch(`${MOCK}/rest/v1/Booking`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "b-under-way", propertyId: "p2", guestName: "Under Way", checkIn: nowIso(-20), checkOut: nowIso(20), status: "CONFIRMED", source: "AIRBNB", externalUid: "underway@airbnb.com", guestCount: 1, notes: null }) });
feeds[path(URL1)] = { status: 200, body: cal(event({ ...R1b, start: "20270612", end: "20270615" }), event(BLK), event({ uid: "esc-1@airbnb.com", start: "20271001", end: "20271003", summary: "Cruz\\, Ana \\; family" })) };
const s8 = await sync({ propertyId: "p2", airbnbIcalUrl: URL1 });
check("sync after a staff cancel succeeds", s8.status === 200, JSON.stringify(s8.json));
const r1c = (await byUid(R1.uid))[0];
check("…the cancelled stay stays cancelled, dates untouched", r1c?.status === "CANCELLED" && r1c?.checkIn === manila(R1b.start, "14"), `${r1c?.status} ${r1c?.checkIn}`);
check("a stay already under way isn't cancelled when it leaves the feed", (await byUid("underway@airbnb.com"))[0]?.status === "CONFIRMED");
check("escaped characters in a name are read", (await byUid("esc-1@airbnb.com"))[0]?.guestName === "Cruz, Ana ; family", (await byUid("esc-1@airbnb.com"))[0]?.guestName);

// 5c. A real calendar site over the internet (Google's public PH holidays), through every real check.
const GOOGLE = "https://calendar.google.com/calendar/ical/en.philippines%23holiday%40group.v.calendar.google.com/public/basic.ics";
const g = await sync({ propertyId: "p3", airbnbIcalUrl: GOOGLE });
check("a real public calendar downloads and imports", g.status === 200 && g.json?.total > 0 && g.json?.imported > 0, `${g.status} ${JSON.stringify(g.json)}`);

// 6. Nightly auto-sync (cron) uses the saved link.
const URL3 = "https://www.airbnb.com/calendar/ical/itest-3.ics";
feeds[path(URL3)] = { status: 200, body: cal(event({ uid: "cron-1@airbnb.com", start: "20270801", end: "20270803" })) };
await fetch(`${MOCK}/rest/v1/Property?id=eq.p1`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ airbnbIcalUrl: URL3, autoSyncEnabled: true }) });
await fetch(`${MOCK}/rest/v1/Property?id=eq.p3`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ autoSyncEnabled: false }) });
const cr = await fetch(BASE + "/api/cron/sync-ical", { headers: { authorization: "Bearer cron-secret-for-tests" } });
const cj = await cr.json().catch(() => null);
check("cron sync runs", cr.status === 200 && cj?.success, `${cr.status} ${JSON.stringify(cj)?.slice(0, 200)}`);
check("…and imports from the saved link", (await byUid("cron-1@airbnb.com", "p1")).length === 1, JSON.stringify(cj?.results));
check("cron without the secret is refused", (await fetch(BASE + "/api/cron/sync-ical")).status === 401);

// 7. The page: Sync button reports the result, and comes back after a failure.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addCookies([{ name: "auth-token", value: owner, url: BASE }]);
await ctx.addInitScript(() => localStorage.setItem("integrio_user", JSON.stringify({ id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner", owner_id: null })));
await fetch(`${MOCK}/rest/v1/Property?id=eq.p2`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ airbnbIcalUrl: URL1 }) });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
feeds[path(URL1)] = { status: 200, body: cal(event(R1b), event(BLK), event({ uid: "ui-1@airbnb.com", start: "20270901", end: "20270903" })) };
await page.goto(BASE + "/dashboard/ical");
try {
const card = page.locator("text=Garden Studio").first().locator("xpath=ancestor::*[.//button[contains(., 'Sync')]][1]");
const btn = card.getByRole("button", { name: /sync/i }).first();
await btn.waitFor({ timeout: 15000 });
await btn.click();
await page.getByText(/imported/i).first().waitFor({ timeout: 15000 }).catch(() => {});
const okText = await card.innerText();
check("page: sync shows what was imported", /1 new booking/i.test(okText), okText.replace(/\s+/g, " ").slice(0, 200));
await page.screenshot({ path: "ical-sync-ok.png", fullPage: true });
feeds[path(URL1)] = { status: 500, body: "boom" };
await btn.click();
await page.waitForTimeout(2500);
const failText = await card.innerText();
check("page: a failed sync says why", /500/.test(failText), failText.replace(/\s+/g, " ").slice(0, 200));
check("page: the Sync button works again after a failure", await btn.isEnabled() && !/Syncing/i.test(await btn.innerText()), await btn.innerText());
await page.screenshot({ path: "ical-sync-fail.png", fullPage: true });
} catch (e) {
  check("page: sync flow ran", false, String(e).split("\n")[0]);
  await page.screenshot({ path: "ical-sync-debug.png", fullPage: true });
}
check("page: no errors", errors.length === 0, errors.join(" | "));
await browser.close();
server.close();
console.log(results.join("\n"));
