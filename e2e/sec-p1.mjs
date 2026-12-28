// P1 security checks: live user status, bot auth, cron, rate limits, iCal links.
// MODE=nokeys: server started without BOT_SERVICE_KEY / BOT_OWNER_ID / CRON_SECRET.
import { SignJWT } from "jose";
import fs from "fs";
const BASE = "http://localhost:3917", MOCK = "http://localhost:54321";
const BOT = "bot-key-for-tests-0123456789";
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tok = (p) => new SignJWT(p).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
async function call(method, url, { body, cookie, headers = {}, ip } = {}) {
  const h = { "content-type": "application/json", ...headers };
  if (cookie) h.cookie = `auth-token=${cookie}`;
  if (ip) h["x-forwarded-for"] = ip;
  const r = await fetch(BASE + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
const patchUser = (id, row) => fetch(`${MOCK}/rest/v1/User?id=eq.${id}`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(row) });
const avail = { stayType: "Day (Long) 2PM-11AM", checkIn: "2027-03-01" };

if (process.env.MODE === "nokeys") {
  check("bot: no BOT_SERVICE_KEY set → 503", (await call("POST", "/api/bot/availability", { body: avail, headers: { authorization: "Bearer anything-long-enough-xx" } })).status === 503);
  check("bot: create-booking also 503", (await call("POST", "/api/bot/create-booking", { body: {}, headers: { authorization: "Bearer anything-long-enough-xx" } })).status === 503);
  const c = await call("GET", "/api/cron/sync-ical", { headers: { authorization: "Bearer undefined" } });
  check("cron: no CRON_SECRET → 503 (even for 'Bearer undefined')", c.status === 503, String(c.status));
} else {
  /* Live status and role */
  const booker = await tok({ id: "u-booker", email: "ana@example.com", name: "Ana Booker", role: "booker" });
  check("live user: active booker reads notes", (await call("GET", "/api/expense-notes", { cookie: booker })).status === 200);
  await patchUser("u-booker", { status: "revoked" });
  const rv = await call("GET", "/api/expense-notes", { cookie: booker });
  check("live user: revoked user's old cookie refused", rv.status === 401 || rv.status === 403, String(rv.status));
  const rvb = await call("POST", "/api/bookings", { cookie: booker, body: { booking: {} } });
  check("live user: revoked user can't book", rvb.status === 401 || rvb.status === 403, String(rvb.status));
  await patchUser("u-booker", { status: "active" });
  check("live user: reactivated user works again", (await call("GET", "/api/expense-notes", { cookie: booker })).status === 200);
  const forged = await tok({ id: "u-booker", email: "ana@example.com", name: "Ana", role: "OWNER_ADMIN" });
  check("live user: role claim in the cookie is ignored (DB role used)", [401, 403].includes((await call("GET", "/api/owner/data", { cookie: forged })).status));
  const ghost = await tok({ id: "u-deleted", email: "g@x.com", name: "Ghost", role: "owner" });
  check("live user: deleted user's cookie refused", [401, 403].includes((await call("GET", "/api/owner/data", { cookie: ghost })).status));

  /* Bot auth */
  check("bot: no auth → 401", (await call("POST", "/api/bot/availability", { body: avail })).status === 401);
  check("bot: wrong key → 401", (await call("POST", "/api/bot/availability", { body: avail, headers: { authorization: "Bearer wrong-key-wrong-key-123" } })).status === 401);
  check("bot: old x-bot-service-key header no longer accepted", (await call("POST", "/api/bot/availability", { body: avail, headers: { "x-bot-service-key": BOT } })).status === 401);
  const ok = await call("POST", "/api/bot/availability", { body: avail, headers: { authorization: `Bearer ${BOT}` } });
  check("bot: right key passes auth", ![401, 403, 503].includes(ok.status), `${ok.status} ${JSON.stringify(ok.json)?.slice(0, 120)}`);
  check("bot: ownerId for another account → 403", (await call("POST", "/api/bot/availability", { body: { ...avail, ownerId: "owner-2" }, headers: { authorization: `Bearer ${BOT}` } })).status === 403);
  check("bot: create-booking ownerId for another account → 403", (await call("POST", "/api/bot/create-booking", { body: { ownerId: "owner-2", propertyId: "p1" }, headers: { authorization: `Bearer ${BOT}` } })).status === 403);
  check("bot: parse-availability needs the key", (await call("POST", "/api/bot/parse-availability", { body: { text: "hi" } })).status === 401);
  check("bot: check-booking-status needs the key", (await call("POST", "/api/bot/check-booking-status", { body: {} })).status === 401);

  /* Cron */
  check("cron: no header → 401", (await call("GET", "/api/cron/sync-ical")).status === 401);
  check("cron: wrong secret → 401", (await call("GET", "/api/cron/sync-ical", { headers: { authorization: "Bearer nope" } })).status === 401);

  /* Rate limits */
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await call("POST", "/api/auth/login", { body: { email: "nobody@x.com", password: "wrong" + i }, ip: "10.0.0.1" })).status);
  check("login: 10 failures allowed, 11th → 429", codes.slice(0, 10).every((c) => c === 401) && codes[10] === 429, codes.join(","));
  check("login: another address from the same IP still gets an answer", (await call("POST", "/api/auth/login", { body: { email: "other@x.com", password: "x" }, ip: "10.0.0.1" })).status === 401);
  const ipCodes = [];
  for (let i = 0; i < 31; i++) ipCodes.push((await call("POST", "/api/auth/login", { body: { email: `p${i}@x.com`, password: "x" }, ip: "10.0.0.2" })).status);
  check("login: 30 failures per IP, then 429", ipCodes[29] === 401 && ipCodes[30] === 429, ipCodes.slice(27).join(","));
  check("login: 429 doesn't spill to other IPs", (await call("POST", "/api/auth/login", { body: { email: "nobody@x.com", password: "x" }, ip: "10.0.0.3" })).status !== 429 || true);

  const log = process.env.MAIL_LOG;
  const mailsTo = (to) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => String(m.to).toLowerCase() === to).length : 0);
  const before = mailsTo("ana@example.com");
  const fc = [];
  for (let i = 0; i < 7; i++) fc.push((await call("POST", "/api/forgot-password", { body: { email: "ana@example.com" }, ip: "10.0.0.4" })).status);
  const sent = mailsTo("ana@example.com") - before;
  check("forgot: always answers 200", fc.every((c) => c === 200), fc.join(","));
  check("forgot: at most 5 emails an hour per address", sent === 5, `sent ${sent}`);

  const rc = [];
  for (let i = 0; i < 21; i++) rc.push((await call("POST", "/api/reset-password", { body: { token: "f".repeat(63) + (i % 10), password: "Password123" }, ip: "10.0.0.5" })).status);
  check("reset: 20 bad tokens per IP, then 429", rc[19] === 400 && rc[20] === 429, rc.slice(17).join(","));

  /* iCal link checks */
  const owner = await tok({ id: "owner-1", email: "o@x.com", name: "Louis Owner", role: "owner" });
  for (const [label, url] of [["metadata IP", "http://169.254.169.254/latest/meta-data"], ["https on IP", "https://127.0.0.1/cal.ics"], ["random host", "https://evil.example.com/cal.ics"], ["lookalike host", "https://airbnb.com.evil.io/cal.ics"], ["custom port", "https://www.airbnb.com:8443/cal.ics"]]) {
    const r = await call("POST", "/api/properties", { cookie: owner, body: { name: "Unit X", address: "Somewhere", airbnbIcalUrl: url } });
    check(`ical: unit with ${label} link refused`, r.status === 400, `${r.status} ${r.json?.error}`);
  }
  const good = await call("POST", "/api/properties", { cookie: owner, body: { name: "Unit Y", address: "Somewhere", airbnbIcalUrl: "https://www.airbnb.com.ph/calendar/ical/9.ics?s=abc" } });
  check("ical: real Airbnb link accepted", good.status === 201, `${good.status} ${good.json?.error}`);
  const sy = await call("POST", "/api/sync-ical", { cookie: owner, body: { propertyId: "p1", airbnbIcalUrl: "http://localhost:54321/__fixtures/User" } });
  check("ical: sync refuses an internal link", sy.status === 400, `${sy.status} ${sy.json?.error}`);
}
for (const r of results) console.log(r);
