// Staffing step 4: the web time clock, the kiosk tablet and the staff-clock cron.
import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const MOCK = "http://localhost:54321";
const CRON = "cron-secret-for-tests";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const U = {
  admin: { id: "admin-1", name: "Platform Admin", email: "ad@x.com", role: "SUPER_ADMIN", owner_id: null },
  owner: { id: "owner-1", name: "Louis Owner", email: "o@x.com", role: "owner", owner_id: null },
  owner2: { id: "owner-2", name: "Carla Owner", email: "c@x.com", role: "owner", owner_id: null },
  booker: { id: "u-booker", name: "Ana Booker", email: "a@x.com", role: "booker", owner_id: "owner-1" },
  hk: { id: "u-hk", name: "Rosa", email: "r@x.com", role: "housekeeping", owner_id: "owner-1" },
  aud: { id: "u-aud", name: "Ben", email: "b@x.com", role: "auditor", owner_id: "owner-1" },
};
const sign = (p) =>
  new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
async function ctxFor(p, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  if (p) {
    await ctx.addCookies([{ name: "auth-token", value: await sign(p), url: BASE }]);
    await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  }
  return ctx;
}
const C = {};
for (const k of Object.keys(U)) C[k] = await ctxFor(U[k]);
async function req(ctx, method, url, data, headers) {
  const r = await ctx.request.fetch(BASE + url, { method, data, headers, failOnStatusCode: false, maxRedirects: 0 });
  let json = null; let text = "";
  try { text = await r.text(); json = JSON.parse(text); } catch {}
  return { status: r.status(), json, text, headers: r.headers() };
}
const api = (who, method, url, data, headers) => req(C[who], method, url, data, headers);
const fx = async (t) => (await fetch(`${MOCK}/__fixtures/${t}`)).json();
const patchRow = (t, match, set) => fetch(`${MOCK}/__patch/${t}`, { method: "POST", body: JSON.stringify({ match, set }) }).then((r) => r.json());
const navLabels = async (page) => page.locator("#app-sidebar nav a").allInnerTexts().then((a) => a.map((s) => s.trim()));
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const ANA = "0b9c3a7e-1111-4a6b-9c1d-000000000001";
const CLK = "/api/staff/clock";
const SET = "/api/owner/staff/settings";
const punch = (who, p, extra = {}, headers) => api(who, "POST", CLK, { punch: p, ...extra }, headers);
const MIN = 60_000;
const manila = (ms) => new Date(ms + 8 * 3_600_000).toISOString();
const hhmm = (ms) => manila(ms).slice(11, 16);
const day = (ms) => manila(ms).slice(0, 10);
const entriesOf = async (emp) => (await fx("TimeEntry")).filter((e) => e.employeeId === emp);
const openOf = async (emp) => (await entriesOf(emp)).find((e) => e.status === "OPEN");
async function shiftFor(emp, startMs, endMs) {
  const r = await api("owner", "POST", "/api/staff/schedule", { action: "create", employeeId: emp, date: day(startMs), start: hhmm(startMs), end: hhmm(endMs) });
  await api("owner", "POST", "/api/staff/schedule", { action: "publish", from: day(startMs), to: day(startMs) });
  return r.json?.shift;
}
const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";

/* ── 1. Off until Staffing is on ── */
{
  const r = await api("booker", "GET", CLK);
  check("clock is off while Staffing is off", r.status === 403, String(r.status));
  const k = await req(await ctxFor(null), "GET", "/api/kiosk");
  check("kiosk API answers signed out", k.status === 200 && k.json?.registered === false && k.json?.canRegister === false, k.text.slice(0, 160));
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: true });
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_staffing", value: true });
}

/* ── 2. First look ── */
const emp = {};
{
  const s = await api("owner", "GET", SET);
  for (const e of s.json?.employees ?? []) emp[e.name.split(" ")[0]] = e.id;
  check("three people set up", emp.Ana === ANA && emp.Rosa && emp.Ben, JSON.stringify(emp));
  check("no kiosks yet", Array.isArray(s.json?.kiosks) && s.json.kiosks.length === 0);
  const r = await api("booker", "GET", CLK);
  check("booker clock GET ok", r.status === 200 && r.json?.employee?.id === ANA && r.json?.clock?.open === null, r.text.slice(0, 200));
  check("booker doesn't see the team", r.json?.canSeeTeam === false && !("team" in r.json));
  check("no location or network rule by default", r.json?.needsLocation === false && r.json?.networkOnly === false);
  const o = await api("owner", "GET", CLK);
  check("owner sees the team, has no clock of their own", o.json?.canSeeTeam === true && o.json?.employee === null && Array.isArray(o.json?.team));
  const op = await punch("owner", "in");
  check("owner can't clock in (not on the staff list)", op.status === 403);
}

/* ── 3. Clock in late, break, clock out ── */
let anaShift, anaEntry;
{
  const now = Date.now();
  anaShift = await shiftFor(ANA, now - 20 * MIN, now + 4 * 60 * MIN);
  const r = await punch("booker", "in");
  check("clock in", r.status === 200 && r.json?.open?.clockIn, `${r.status} ${r.text.slice(0, 200)}`);
  anaEntry = await openOf(ANA);
  check("linked to the shift", anaEntry?.shiftId === anaShift?.id, `${anaEntry?.shiftId} ${anaShift?.id}`);
  check("flagged late (20 minutes, grace 5)", anaEntry?.is_late === true && r.json?.late >= 19 && r.json?.late <= 21, String(r.json?.late));
  check("server time, web source", Math.abs(Date.parse(anaEntry?.clock_in) - Date.now()) < 30_000 && anaEntry?.source === "WEB");
  const late = (await fx("StaffNotification")).find((n) => n.kind === "LATE");
  check("owner told about the late clock-in", late && late.employeeId === null && late.payload?.employeeId === ANA && late.owner_id === "owner-1", JSON.stringify(late));
  const again = await punch("booker", "in");
  check("can't clock in twice", again.status === 409);
  const noBreak = await punch("booker", "break_end");
  check("can't end a break that hasn't started", noBreak.status === 409);
  const b1 = await punch("booker", "break_start");
  check("start a break", b1.status === 200 && b1.json?.open?.onBreakSince);
  const b2 = await punch("booker", "break_start");
  check("can't start two breaks", b2.status === 409);
  const br = (await fx("BreakEntry")).find((b) => b.timeEntryId === anaEntry.id);
  await patchRow("BreakEntry", { id: br.id }, { started_at: new Date(Date.now() - 30 * MIN).toISOString() });
  const b3 = await punch("booker", "break_end");
  check("end the break: 30 minutes counted", b3.status === 200 && b3.json?.open?.onBreakSince === null && (await openOf(ANA))?.break_minutes === 30, String((await openOf(ANA))?.break_minutes));
  const out = await punch("booker", "out");
  const done = (await entriesOf(ANA)).find((e) => e.id === anaEntry.id);
  check("clock out", out.status === 200 && out.json?.open === null && done?.status === "SUBMITTED" && done?.clock_out && done?.break_minutes === 30, out.text.slice(0, 200));
  const out2 = await punch("booker", "out");
  check("can't clock out twice", out2.status === 409);
  const g = await api("booker", "GET", CLK);
  check("this week lists the punch", g.json?.clock?.entries?.some((e) => e.id === anaEntry.id && e.late && e.breakMinutes === 30));
  check("no IP or location in the staff view", !/clock_in_ip|clock_in_lat|photo_url/.test(g.text));
  const bad = await punch("booker", "teleport");
  check("unknown punch refused", bad.status === 400);
}

/* ── 4. No shift, early, the team view ── */
{
  const r = await punch("hk", "in");
  const rosa = await openOf(emp.Rosa);
  check("clock in with no shift", r.status === 200 && rosa?.shiftId === null && rosa?.is_late === false);
  const now = Date.now();
  const benShift = await shiftFor(emp.Ben, now + 60 * MIN, now + 4 * 60 * MIN);
  const b = await punch("aud", "in");
  const ben = await openOf(emp.Ben);
  check("an hour early still links the shift", b.status === 200 && ben?.shiftId === benShift?.id && ben?.is_late === false);
  check("owner told about the early clock-in", (await fx("StaffNotification")).some((n) => n.kind === "EARLY" && n.payload?.employeeId === emp.Ben && n.payload?.minutes >= 59));
  const o = await api("owner", "GET", CLK);
  const names = (o.json?.team ?? []).map((t) => t.name);
  check("owner sees who's on the clock", names.includes("Rosa Housekeeper") && names.includes("Ben Auditor") && !names.includes("Ana Booker"), names.join(","));
  check("team view has no pay", !/base_rate|baseRate|pay_type/.test(o.text));
  const x = await api("owner2", "GET", CLK);
  check("other account sees none of them", (x.json?.team ?? []).length === 0);
  await punch("hk", "out");
}

/* ── 5. Network allow-list ── */
{
  await api("owner", "PATCH", SET, { kind: "settings", ipAllowlist: ["203.0.113.7", "198.51.100.0/24"] });
  const g = await api("booker", "GET", CLK);
  check("network rule shows", g.json?.networkOnly === true);
  const no = await punch("booker", "in", {}, { "x-forwarded-for": "192.0.2.50" });
  check("refused off the workplace network", no.status === 403 && no.json?.reason === "network", `${no.status} ${no.text.slice(0, 120)}`);
  const ok = await punch("booker", "in", {}, { "x-forwarded-for": "198.51.100.23" });
  check("allowed inside the range", ok.status === 200, `${ok.status} ${ok.text.slice(0, 120)}`);
  check("the address is recorded", (await openOf(ANA))?.clock_in_ip === "198.51.100.23");
  await punch("booker", "out", {}, { "x-forwarded-for": "203.0.113.7" });
  await api("owner", "PATCH", SET, { kind: "settings", ipAllowlist: [] });
}

/* ── 6. Allowed areas ── */
{
  const badUnit = await api("owner", "PATCH", SET, { kind: "settings", geofence: [{ propertyId: "not-mine", lat: 14.5, lng: 121, radiusM: 150 }] });
  check("an area at someone else's unit is refused", badUnit.status === 400, badUnit.text.slice(0, 120));
  const badR = await api("owner", "PATCH", SET, { kind: "settings", geofence: [{ lat: 14.5, lng: 121, radiusM: 5 }] });
  check("a 5 m radius is refused", badR.status === 400);
  const badLat = await api("owner", "PATCH", SET, { kind: "settings", geofence: [{ lat: 95, lng: 121, radiusM: 100 }] });
  check("latitude 95 is refused", badLat.status === 400);
  const ok = await api("owner", "PATCH", SET, { kind: "settings", geofence: [{ propertyId: "", lat: "14.5649", lng: "121.0365", radiusM: "150" }] });
  const stored = (await fx("StaffSettings")).find((s) => s.owner_id === "owner-1")?.geofence;
  check("an area is saved", ok.status === 200 && stored?.[0]?.radius_m === 150 && stored[0].propertyId === null && stored[0].lat === 14.5649, JSON.stringify(stored));
  const g = await api("booker", "GET", CLK);
  check("location rule shows", g.json?.needsLocation === true);
  const none = await punch("booker", "in");
  check("no location: refused", none.status === 400 && none.json?.reason === "location");
  const far = await punch("booker", "in", { lat: 14.6, lng: 121.1 });
  check("far away: refused with the distance", far.status === 403 && far.json?.reason === "too_far" && /km away/.test(far.json?.error), far.text.slice(0, 160));
  const near = await punch("booker", "in", { lat: 14.5652, lng: 121.0368 });
  check("inside the area: allowed", near.status === 200);
  check("location recorded", (await openOf(ANA))?.clock_in_lat === 14.5652);
  await punch("booker", "out", { lat: 14.5652, lng: 121.0368 });
  await api("owner", "PATCH", SET, { kind: "settings", geofence: [] });
  check("areas cleared", (await fx("StaffSettings")).find((s) => s.owner_id === "owner-1")?.geofence === null);
}

/* ── 7. Kiosk: set up in the browser ── */
let kiosk;
{
  const anon = await ctxFor(null, { width: 1024, height: 768 });
  const p0 = await anon.newPage();
  await p0.goto(BASE + "/kiosk", { waitUntil: "networkidle" });
  check("an unset tablet asks for the owner", /Set up this kiosk/.test(await p0.locator("body").innerText()) && (await p0.getByRole("link", { name: "Owner sign-in" }).count()) === 1);
  check("kiosk page title", (await p0.title()).startsWith("Kiosk"));
  await anon.close();

  const bk = await api("booker", "POST", "/api/kiosk", { action: "register", name: "Sneaky" });
  check("staff can't make a kiosk", bk.status === 403);

  kiosk = await ctxFor(U.owner, { width: 1024, height: 768 });
  const p = await kiosk.newPage();
  await p.goto(BASE + "/kiosk", { waitUntil: "networkidle" });
  check("signed-in owner can make it a kiosk", /Use this tablet as a kiosk/.test(await p.locator("body").innerText()));
  await p.getByLabel("Name this tablet").fill("Front desk tablet");
  await p.getByRole("button", { name: "Make this a kiosk" }).click();
  await p.getByText("Tap your name").waitFor({ timeout: 8000 });
  const dev = (await fx("KioskDevice")).find((d) => d.owner_id === "owner-1");
  check("device stored with a hashed token", dev?.name === "Front desk tablet" && /^[0-9a-f]{64}$/.test(dev.token_hash));
  const cookies = await kiosk.cookies();
  const kc = cookies.find((c) => c.name === "integrio-kiosk");
  check("kiosk cookie is http-only and long-lived", kc?.httpOnly === true && kc.expires * 1000 - Date.now() > 300 * 86_400_000);
  // Sign the owner out: the kiosk keeps working on its own cookie.
  await kiosk.clearCookies();
  await kiosk.addCookies([{ name: "integrio-kiosk", value: kc.value, url: BASE }]);
  await kiosk.addInitScript(() => localStorage.removeItem("integrio_user"));
  await p.close();
}

/* ── 8. Kiosk API ── */
{
  const g = await req(kiosk, "GET", "/api/kiosk");
  check("signed-out kiosk lists the team", g.json?.registered === true && g.json?.people?.length === 3 && g.json?.business === "Louis Owner", g.text.slice(0, 200));
  check("kiosk shows no pay or PIN hashes", !/base_rate|kiosk_pin_hash|baseRate|pay_type|\$2[aby]\$/.test(g.text));
  const noPin = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "4821" });
  check("no PIN set yet", noPin.status === 400 && /PIN yet/.test(noPin.json?.error));
  await api("owner", "PATCH", SET, { kind: "employee", id: ANA, pin: "4821" });
  await api("owner", "PATCH", SET, { kind: "employee", id: emp.Rosa, pin: "1111" });
  const wrong = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "0000" });
  check("wrong PIN says tries left", wrong.status === 401 && /4 tries left/.test(wrong.json?.error), wrong.text);
  check("wrong PIN recorded", (await fx("KioskAttempt")).filter((a) => a.employeeId === ANA).length === 1);
  const shortPin = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "12" });
  check("a 2-digit PIN is refused before checking", shortPin.status === 400 && (await fx("KioskAttempt")).length === 1);
  const ok = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "4821" });
  check("right PIN", ok.status === 200 && ok.json?.name === "Ana Booker" && ok.json?.open === null);
  const inn = await req(kiosk, "POST", "/api/kiosk", { action: "punch", employeeId: ANA, pin: "4821", punch: "in" });
  check("kiosk clock-in", inn.status === 200 && (await openOf(ANA))?.source === "KIOSK", inn.text.slice(0, 160));
  const st = await req(kiosk, "GET", "/api/kiosk");
  check("kiosk shows Ana in", st.json?.people?.find((x) => x.id === ANA)?.status === "in");
  const badPunch = await req(kiosk, "POST", "/api/kiosk", { action: "punch", employeeId: ANA, pin: "9999", punch: "out" });
  check("a punch needs the right PIN too", badPunch.status === 401 && (await openOf(ANA)));

  await api("owner", "PATCH", SET, { kind: "settings", kioskPhoto: true });
  check("kiosk knows photos are on", (await req(kiosk, "GET", "/api/kiosk")).json?.photo === true);
  const noPhoto = await req(kiosk, "POST", "/api/kiosk", { action: "punch", employeeId: ANA, pin: "4821", punch: "out" });
  check("photo required when on", noPhoto.status === 400 && noPhoto.json?.reason === "photo");
  const junk = await req(kiosk, "POST", "/api/kiosk", { action: "punch", employeeId: ANA, pin: "4821", punch: "out", photo: "data:text/html;base64,PHNjcmlwdD4=" });
  check("a non-JPEG is refused", junk.status === 400 && junk.json?.reason === "photo");
  const withPhoto = await req(kiosk, "POST", "/api/kiosk", { action: "punch", employeeId: ANA, pin: "4821", punch: "out", photo: JPEG });
  const last = (await entriesOf(ANA)).sort((a, b) => Date.parse(b.clock_in) - Date.parse(a.clock_in))[0];
  check("clock-out with a photo", withPhoto.status === 200 && last.status === "SUBMITTED" && /^owner-1\/0b9c3a7e-1111-4a6b-9c1d-000000000001\/\d+\.jpg$/.test(last.photo_url ?? ""), `${withPhoto.status} ${last.photo_url}`);
  await api("owner", "PATCH", SET, { kind: "settings", kioskPhoto: false });

  // Five wrong PINs lock Rosa out for a while, even with the right one.
  let lastWrong;
  for (let i = 0; i < 5; i++) lastWrong = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: emp.Rosa, pin: "2222" });
  check("fifth wrong PIN: try later", lastWrong.status === 401 && /Try again later/.test(lastWrong.json?.error), lastWrong.text);
  const locked = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: emp.Rosa, pin: "1111" });
  check("then locked even with the right PIN", locked.status === 429 && /Try again in 1[45] minutes/.test(locked.json?.error), locked.text);
  const anaFine = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "4821" });
  check("others aren't locked out", anaFine.status === 200);
  const other = await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: "0b9c3a7e-2222-4a6b-9c1d-000000000002", pin: "1234" });
  check("someone from another account isn't found", other.status === 404);
  const none = await req(await ctxFor(null), "POST", "/api/kiosk", { action: "punch", employeeId: ANA, pin: "4821", punch: "in" });
  check("without the kiosk cookie: refused", none.status === 401);
  const forged = await ctxFor(null);
  await forged.addCookies([{ name: "integrio-kiosk", value: "x".repeat(43), url: BASE }]);
  check("a made-up kiosk cookie: refused", (await req(forged, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "4821" })).status === 401);
}

/* ── 9. Kiosk in the browser ── */
{
  const p = await kiosk.newPage();
  await p.goto(BASE + "/kiosk", { waitUntil: "networkidle" });
  await p.getByRole("button", { name: /^Ana Booker, clocked out/ }).click();
  await p.getByText("Enter your PIN").waitFor();
  for (const d of "0000") await p.getByRole("button", { name: d, exact: true }).click();
  await p.getByRole("button", { name: "Enter", exact: true }).click();
  await p.getByText(/Wrong PIN/).waitFor({ timeout: 5000 });
  check("wrong PIN shown on the pad", true);
  await p.keyboard.type("4821");
  await p.keyboard.press("Enter");
  await p.getByRole("button", { name: "Clock in" }).waitFor({ timeout: 5000 });
  check("keyboard PIN works", true);
  await p.getByRole("button", { name: "Clock in" }).click();
  await p.getByText("Clocked in, Ana").waitFor({ timeout: 5000 });
  check("clocked in from the kiosk", (await openOf(ANA))?.source === "KIOSK");
  await p.screenshot({ path: "kiosk-done.png" });
  await p.getByRole("button", { name: "Done" }).click();
  await p.getByRole("button", { name: /^Ana Booker, clocked in/ }).waitFor({ timeout: 5000 });
  check("list shows Ana clocked in", true);
  check("kiosk fits a tablet", (await overflow(p)) <= 0);
  await p.screenshot({ path: "kiosk-list.png" });
  await p.getByRole("button", { name: /^Ana Booker/ }).click();
  await p.keyboard.type("4821");
  await p.keyboard.press("Enter");
  await p.getByRole("button", { name: "Clock out" }).click();
  await p.getByText("Clocked out, Ana").waitFor({ timeout: 5000 });
  check("clocked out from the kiosk", !(await openOf(ANA)));
  await p.getByRole("button", { name: "Done" }).click();
  await p.getByRole("button", { name: /^Rosa/ }).click();
  await p.getByRole("button", { name: "Not me" }).click();
  check("Not me goes back", (await p.getByText("Tap your name").count()) === 1);
  await p.close();
  const ph = await kiosk.newPage();
  await ph.setViewportSize({ width: 390, height: 844 });
  await ph.goto(BASE + "/kiosk", { waitUntil: "networkidle" });
  check("kiosk fits a phone", (await overflow(ph)) <= 0);
  await ph.close();
}

/* ── 10. The cron ── */
let autoClosedIn = "";
{
  const noAuth = await fetch(BASE + "/api/cron/staff-clock");
  check("cron needs the secret", noAuth.status === 401);
  const wrong = await fetch(BASE + "/api/cron/staff-clock", { headers: { authorization: "Bearer nope-nope-nope-nope" } });
  check("cron refuses a wrong secret", wrong.status === 401);

  // Ana forgot to clock out 17 hours ago, with a break still running.
  await punch("booker", "in");
  await punch("booker", "break_start");
  const forgot = await openOf(ANA);
  const now = Date.now();
  await patchRow("TimeEntry", { id: forgot.id }, { clock_in: new Date(now - 17 * 60 * MIN).toISOString(), shiftId: null });
  const br = (await fx("BreakEntry")).find((b) => b.timeEntryId === forgot.id && !b.ended_at);
  await patchRow("BreakEntry", { id: br.id }, { started_at: new Date(now - 90 * MIN).toISOString() });
  // Rosa's shift started 30 minutes ago and she hasn't come; move her old punches out of the way.
  for (const e of await entriesOf(emp.Rosa)) await patchRow("TimeEntry", { id: e.id }, { clock_in: new Date(now - 30 * 60 * MIN).toISOString(), clock_out: new Date(now - 29 * 60 * MIN).toISOString() });
  const rosaShift = await shiftFor(emp.Rosa, now - 30 * MIN, now + 3 * 60 * MIN);

  const r = await fetch(BASE + "/api/cron/staff-clock", { headers: { authorization: `Bearer ${CRON}` } });
  const j = await r.json();
  // The mock's User rows don't all carry the Staffing column, so it may count more accounts.
  check("cron runs", r.status === 200 && j.accounts >= 2, JSON.stringify(j));
  check("one forgotten punch closed", j.closed === 1, JSON.stringify(j));
  const closed = (await entriesOf(ANA)).find((e) => e.id === forgot.id);
  autoClosedIn = closed.clock_in;
  check("closed 16 hours after clock-in, flagged", closed.status === "SUBMITTED" && closed.auto_closed === true && Date.parse(closed.clock_out) === Date.parse(closed.clock_in) + 16 * 60 * MIN, `${closed.clock_in} ${closed.clock_out}`);
  check("its running break ended at the same time: 30 minutes", closed.break_minutes === 30 && (await fx("BreakEntry")).find((b) => b.id === br.id)?.ended_at === closed.clock_out, String(closed.break_minutes));
  check("Ana told about the auto clock-out", (await fx("StaffNotification")).some((n) => n.kind === "AUTO_CLOCKOUT" && n.employeeId === ANA));
  check("Ben's open punch left alone", !!(await openOf(emp.Ben)));
  check("one no-show", j.noShows === 1, JSON.stringify(j));
  const ns = (await fx("StaffNotification")).filter((n) => n.kind === "NO_SHOW");
  check("owner told Rosa didn't come", ns.length === 1 && ns[0].employeeId === null && ns[0].payload?.shiftId === rosaShift?.id && ns[0].payload?.name === "Rosa Housekeeper", JSON.stringify(ns[0]?.payload));
  const again = await (await fetch(BASE + "/api/cron/staff-clock", { headers: { authorization: `Bearer ${CRON}` } })).json();
  check("running again changes nothing", again.closed === 0 && again.noShows === 0 && (await fx("StaffNotification")).filter((n) => n.kind === "NO_SHOW").length === 1, JSON.stringify(again));
}

/* ── 11. Web clock in the browser ── */
{
  const p = await C.booker.newPage();
  await p.goto(BASE + "/staff/clock", { waitUntil: "networkidle" });
  check("booker nav has Time clock", (await navLabels(p)).includes("Time clock"));
  check("clock page title", (await p.title()).startsWith("Time clock"));
  const heading = () => p.locator("main h2").first().innerText();
  check("starts clocked out", (await heading()) === "Not clocked in", await heading());
  // 17 hours ago may be last week (on a Monday morning); the week list starts on Monday.
  const t = Date.now() + 8 * 3_600_000;
  const monday = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate() - ((new Date(t).getUTCDay() + 6) % 7)) - 8 * 3_600_000;
  const inWeek = Date.parse(autoClosedIn) >= monday;
  check(`auto clock-out ${inWeek ? "shown" : "not shown (last week)"} on the week`, /Auto clock-out/.test(await p.locator("main").innerText()) === inWeek);
  await p.getByRole("button", { name: "Clock in" }).click();
  await p.getByRole("heading", { name: "On the clock" }).waitFor({ timeout: 6000 });
  check("clocked in from the page", /Clocked in at/.test(await p.locator("body").innerText()));
  await p.getByRole("button", { name: "Start break" }).click();
  await p.getByRole("heading", { name: "On a break" }).waitFor({ timeout: 6000 });
  check("break from the page", true);
  await p.getByRole("button", { name: "End break" }).click();
  await p.getByRole("heading", { name: "On the clock" }).waitFor({ timeout: 6000 });
  await p.screenshot({ path: "clock-staff.png", fullPage: true });
  await p.getByRole("button", { name: "Clock out" }).click();
  await p.getByRole("heading", { name: "Not clocked in" }).waitFor({ timeout: 6000 });
  check("clocked out from the page", !(await openOf(ANA)));

  // A refused punch shows its reason.
  await api("owner", "PATCH", SET, { kind: "settings", ipAllowlist: ["203.0.113.7"] });
  await p.reload({ waitUntil: "networkidle" });
  await p.getByRole("button", { name: "Clock in" }).click();
  await p.getByRole("alert").filter({ hasText: "workplace network" }).waitFor({ timeout: 6000 });
  check("network refusal shown", true);
  check("network note shown", /Only on the workplace network/.test(await p.locator("main").innerText()));
  await api("owner", "PATCH", SET, { kind: "settings", ipAllowlist: [] });
  await p.close();

  const ph = await (await ctxFor(U.booker, { width: 390, height: 844 })).newPage();
  await ph.goto(BASE + "/staff/clock", { waitUntil: "networkidle" });
  check("clock fits a phone", (await overflow(ph)) <= 0, String(await overflow(ph)));
  await ph.close();

  const o = await C.owner.newPage();
  await o.goto(BASE + "/staff/clock", { waitUntil: "networkidle" });
  check("owner nav has Time clock", (await navLabels(o)).includes("Time clock"));
  const body = await o.locator("main").innerText();
  check("owner sees who's on the clock", /On the clock now \(1\)/i.test(body) && /Ben Auditor/.test(body), body.slice(0, 300));
  check("owner has the kiosk link", (await o.getByRole("link", { name: "Kiosk" }).count()) === 1);
  await o.screenshot({ path: "clock-owner.png", fullPage: true });

  // Staff setup: kiosk list and allowed areas.
  await o.goto(BASE + "/staff/settings", { waitUntil: "networkidle" });
  await o.getByRole("tab", { name: "Settings" }).click();
  const st = await o.locator("main").innerText();
  check("Staff setup lists the kiosk", /Front desk tablet/.test(st) && /Last used/.test(st));
  await o.getByRole("button", { name: "Add an area" }).click();
  const area = o.getByRole("group", { name: "Allowed area 1" });
  await area.getByLabel("Latitude").fill("14.5649");
  await area.getByLabel("Longitude").fill("121.0365");
  await area.getByLabel("Unit").selectOption({ label: "Seaview Loft" });
  await o.getByRole("button", { name: "Save settings" }).click();
  await o.waitForTimeout(900);
  const fence = (await fx("StaffSettings")).find((s) => s.owner_id === "owner-1")?.geofence;
  check("area saved from Staff setup", fence?.[0]?.propertyId === "p1" && fence[0].radius_m === 150, JSON.stringify(fence));
  await o.screenshot({ path: "clock-settings.png", fullPage: true });
  await api("owner", "PATCH", SET, { kind: "settings", geofence: [] });

  // Stop the kiosk from Staff setup.
  await o.getByRole("button", { name: "Stop" }).click();
  await o.getByRole("button", { name: "Stop kiosk" }).click();
  await o.waitForTimeout(900);
  check("kiosk stopped", !!(await fx("KioskDevice")).find((d) => d.owner_id === "owner-1")?.revoked_at);
  await o.close();
  const dead = await req(kiosk, "GET", "/api/kiosk");
  check("a stopped kiosk is no longer set up", dead.json?.registered === false);
  check("and can't punch", (await req(kiosk, "POST", "/api/kiosk", { action: "check", employeeId: ANA, pin: "4821" })).status === 401);
  const x = await api("owner2", "PATCH", SET, { kind: "kiosk_revoke", id: (await fx("KioskDevice"))[0].id });
  check("another account can't stop it", x.status === 404);
}

/* ── 12. Staffing off ── */
{
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: false });
  const r = await punch("aud", "out");
  check("clock off again", r.status === 403);
  const p = await C.hk.newPage();
  await p.goto(BASE + "/housekeeping", { waitUntil: "networkidle" });
  check("menu item gone", !(await navLabels(p)).includes("Time clock"));
  await p.close();
}

await browser.close();
console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\nclock: ${results.length - fail} pass, ${fail} fail`);
