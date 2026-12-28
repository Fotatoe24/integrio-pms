import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const MOCK = "http://localhost:54321";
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
async function ctxFor(p, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  return ctx;
}
const C = {};
for (const k of Object.keys(U)) C[k] = await ctxFor(U[k]);
async function api(who, method, url, data) {
  const r = await C[who].request.fetch(BASE + url, { method, data, failOnStatusCode: false, maxRedirects: 0 });
  let json = null; let text = "";
  try { text = await r.text(); json = JSON.parse(text); } catch {}
  return { status: r.status(), json, text, headers: r.headers() };
}
const fx = async (t) => (await fetch(`${MOCK}/__fixtures/${t}`)).json();
const navLabels = async (page) => page.locator("#app-sidebar nav a").allInnerTexts().then((a) => a.map((s) => s.trim()));
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const YEAR = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 4));
const ANA = "0b9c3a7e-1111-4a6b-9c1d-000000000001";
const S = "/api/owner/staff/settings";
const patch = (who, json) => api(who, "PATCH", S, json);

/* ── 1. Off by default ── */
{
  const r = await api("owner", "GET", S);
  check("off: settings API 403", r.status === 403 && /Staffing is turned off/.test(r.json?.error), `${r.status} ${r.json?.error}`);
  const s = await api("owner", "GET", "/api/account/settings");
  check("off: staffingEnabled false", s.json?.staffingEnabled === false);
  const p = await C.owner.newPage();
  await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
  check("off: no Staff section", (await p.locator("#app-sidebar").getByText("Staff setup").count()) === 0 && (await p.locator("#app-sidebar").getByRole("button", { name: /^Staff/ }).count()) === 0);
  await p.goto(BASE + "/staff/settings", { waitUntil: "networkidle" });
  check("off: page shows the notice", await p.getByText("Staffing isn't turned on").isVisible());
  await p.close();
  check("off: nothing was set up", (await fx("StaffSettings")).length === 0 && (await fx("PayRule")).length === 0);
}

/* ── 2. Admin switches it on ── */
{
  const p = await C.admin.newPage();
  await p.goto(BASE + "/admin/accounts", { waitUntil: "networkidle" });
  const sw = p.getByRole("switch", { name: "Staffing for Louis Owner" });
  check("admin has a Staffing switch (6 switches)", (await sw.count()) === 1 && (await p.getByRole("switch", { name: /for Louis Owner$/ }).count()) === 6);
  await sw.click();
  await p.waitForTimeout(700);
  check("Staffing switch on", (await sw.getAttribute("aria-checked")) === "true");
  await p.setViewportSize({ width: 1280, height: 900 });
  check("admin grid fits at 1280", (await overflow(p)) <= 0, String(await overflow(p)));
  await p.screenshot({ path: "staff-admin.png" });
  await p.goto(BASE + "/admin", { waitUntil: "networkidle" });
  check("activity says turned Staffing on", /turned Staffing on for\s*Louis Owner/.test(await p.locator("main").innerText()));
  await p.close();
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_staffing", value: true });
  const own = await api("owner", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: false });
  check("owner can't use the admin switch", own.status === 403, String(own.status));
}

/* ── 3. First use sets the account up ── */
let setup;
{
  const r = await api("owner", "GET", S);
  setup = r.json;
  check("settings GET ok", r.status === 200, `${r.status} ${r.text.slice(0, 200)}`);
  check("one settings row with defaults", (await fx("StaffSettings")).filter((x) => x.owner_id === "owner-1").length === 1 && setup?.settings?.late_grace_minutes === 5 && setup?.settings?.pay_period === "SEMI_MONTHLY");
  check("four leave types", setup?.leaveTypes?.map((t) => t.name).sort().join(",") === "Emergency,Sick,Unpaid,Vacation", JSON.stringify(setup?.leaveTypes?.map((t) => t.name)));
  check("Unpaid leave is unpaid", setup?.leaveTypes?.find((t) => t.name === "Unpaid")?.paid === false);
  check("seven PH pay rules", setup?.rules?.length === 7 && setup.rules.some((x) => x.name === "Night differential" && x.value === 1.1));
  check(`holidays for ${YEAR}`, setup?.holidays?.filter((h) => h.date.startsWith(String(YEAR))).length === 15 && setup.holidays.some((h) => h.date === `${YEAR}-12-25` && h.type === "REGULAR"));
  const names = (setup?.employees ?? []).map((e) => e.name).sort();
  check("an employee per staff login", names.join(",") === "Ana Booker,Ben Auditor,Rosa Housekeeper", names.join(","));
  const emp = await fx("Employee");
  check("existing Employee row claimed, not duplicated", emp.filter((e) => e.userId === "u-booker").length === 1 && emp.find((e) => e.id === ANA).owner_id === "owner-1");
  check("owner isn't added as an employee", !emp.some((e) => e.userId === "owner-1"));
  check("no PIN hash or other accounts in the response", !/kiosk_pin_hash|Off Booker/.test(r.text));
  const again = await api("owner", "GET", S);
  check("second GET adds nothing", again.json?.rules?.length === 7 && again.json?.leaveTypes?.length === 4 && (await fx("Employee")).length === emp.length && (await fx("Holiday")).filter((h) => h.owner_id === "owner-1").length === 15);
}

/* ── 4. People ── */
{
  const ok = await patch("owner", { kind: "employee", id: ANA, payType: "HOURLY", baseRate: "100", restDays: [0], canSchedule: true });
  const ana = (await fx("Employee")).find((e) => e.id === ANA);
  check("set pay and a permission", ok.status === 200 && Number(ana.base_rate) === 100 && ana.can_schedule === true, ok.text);
  for (const [body, why] of [
    [{ payType: "YEARLY" }, /hourly, daily or monthly/],
    [{ baseRate: -5 }, /₱0 or more/],
    [{ restDays: [7] }, /weekdays/],
    [{ pin: "12" }, /4 to 6 digits/],
    [{ canSchedule: "yes" }, /true or false/],
    [{}, /Nothing to change/],
  ]) {
    const r = await patch("owner", { kind: "employee", id: ANA, ...body });
    check(`rejects ${JSON.stringify(body)}`, r.status === 400 && why.test(r.json?.error), `${r.status} ${r.json?.error}`);
  }
  const pin = await patch("owner", { kind: "employee", id: ANA, pin: "4821" });
  const hash = (await fx("Employee")).find((e) => e.id === ANA).kiosk_pin_hash;
  check("PIN stored as a bcrypt hash", pin.status === 200 && /^\$2[aby]\$/.test(hash) && !hash.includes("4821"));
  const g = await api("owner", "GET", S);
  check("response says hasPin, not the hash", g.json?.employees?.find((e) => e.id === ANA)?.hasPin === true && !g.text.includes(hash));
  const add = await patch("owner", { kind: "employee_add", name: "Juan Cleaner" });
  const juan = (await fx("Employee")).find((e) => e.name === "Juan Cleaner");
  check("add a person without login", add.status === 201 && juan?.owner_id === "owner-1" && !juan.userId);
  const none = await patch("owner", { kind: "employee", id: "0b9c3a7e-2222-4a6b-9c1d-000000000002", baseRate: 999 });
  check("can't edit another account's employee", none.status === 404 && Number((await fx("Employee")).find((e) => e.name === "Off Booker").base_rate ?? 0) === 0, String(none.status));
}

/* ── 5. Pay rules ── */
{
  const add = await patch("owner", { kind: "rule", ruleKind: "WEEKDAY", name: "Sunday double", mode: "MULTIPLIER", value: 2, config: { weekdays: [0] } });
  check("add a weekday rule", add.status === 201, add.text);
  const bad = await patch("owner", { kind: "rule", ruleKind: "WEEKDAY", name: "No days", mode: "MULTIPLIER", value: 2 });
  check("weekday rule needs days", bad.status === 400 && /weekdays/.test(bad.json?.error), bad.json?.error);
  const foreign = await patch("owner", { kind: "rule", ruleKind: "PROPERTY", name: "Foreign", mode: "FIXED_RATE", value: 150, config: { propertyIds: ["p-owner2"] } });
  check("unit rule only for own units", foreign.status === 400 && /isn't in this account/.test(foreign.json?.error), foreign.json?.error);
  const unit = await patch("owner", { kind: "rule", ruleKind: "PROPERTY", name: "Seaview rate", mode: "FIXED_RATE", value: 150, config: { propertyIds: ["p1"] } });
  check("unit rule for own unit", unit.status === 201, unit.text);
  const sun = (await fx("PayRule")).find((r) => r.name === "Sunday double");
  const ed = await patch("owner", { kind: "rule", id: sun.id, ruleKind: "WEEKDAY", name: "Sunday double", mode: "MULTIPLIER", value: 1.5, config: { weekdays: [0] }, isActive: false });
  const sun2 = (await fx("PayRule")).find((r) => r.id === sun.id);
  check("edit a rule", ed.status === 200 && Number(sun2.value) === 1.5 && sun2.is_active === false);
  const del = await patch("owner", { kind: "rule_delete", id: sun.id });
  check("delete a rule", del.status === 200 && !(await fx("PayRule")).some((r) => r.id === sun.id));
  const del2 = await patch("owner2", { kind: "rule_delete", id: (await fx("PayRule")).find((r) => r.owner_id === "owner-1").id });
  check("can't delete another account's rule", del2.status === 404);
}

/* ── 6. Holidays and leave types ── */
{
  const add = await patch("owner", { kind: "holiday", date: `${YEAR}-02-10`, name: "Chinese New Year", type: "SPECIAL" });
  const up = await patch("owner", { kind: "holiday", date: `${YEAR}-02-10`, name: "Lunar New Year", type: "SPECIAL" });
  const rows = (await fx("Holiday")).filter((h) => h.owner_id === "owner-1" && h.date === `${YEAR}-02-10`);
  check("add a holiday; same date updates", add.status === 200 && up.status === 200 && rows.length === 1 && rows[0].name === "Lunar New Year");
  const bad = await patch("owner", { kind: "holiday", date: `${YEAR}-02-30`, name: "x", type: "SPECIAL" });
  check("bad date rejected", bad.status === 400);
  const del = await patch("owner", { kind: "holiday_delete", id: rows[0].id });
  check("delete a holiday", del.status === 200);
  const seed = await patch("owner", { kind: "holidays_seed", year: YEAR + 1 });
  check("seed next year", seed.status === 200 && seed.json?.added === 15);
  const lt = await patch("owner", { kind: "leave_type", name: "Bereavement", paid: true });
  const dup = await patch("owner", { kind: "leave_type", name: "Sick" });
  check("add a leave type; duplicate name 409", lt.status === 200 && dup.status === 409 && /already a leave type called Sick/.test(dup.json?.error), `${lt.status} ${dup.status}`);
}

/* ── 7. Settings ── */
{
  const ok = await patch("owner", { kind: "settings", lateGraceMinutes: "10", requireShiftAcceptance: true, autoClockoutTime: "23:30", ipAllowlist: ["203.0.113.7", "198.51.100.0/24"], payPeriod: "WEEKLY" });
  const s = (await fx("StaffSettings")).find((x) => x.owner_id === "owner-1");
  check("save settings", ok.status === 200 && s.late_grace_minutes === 10 && s.require_shift_acceptance === true && s.auto_clockout_time === "23:30" && s.pay_period === "WEEKLY" && s.ip_allowlist.length === 2, ok.text);
  for (const [body, why] of [
    [{ lateGraceMinutes: 999 }, /0 to 240/],
    [{ otDailyHours: 0 }, /1 to 24/],
    [{ autoClockoutTime: "25:00" }, /HH:MM/],
    [{ ipAllowlist: ["not an ip"] }, /IP addresses/],
    [{ leaveVisibility: "EVERYONE" }, /leave visibility/],
    [{}, /Nothing to change/],
  ]) {
    const r = await patch("owner", { kind: "settings", ...body });
    check(`settings rejects ${JSON.stringify(body)}`, r.status === 400 && why.test(r.json?.error), `${r.status} ${r.json?.error}`);
  }
  await patch("owner", { kind: "settings", payPeriod: "SEMI_MONTHLY", requireShiftAcceptance: false });
}

/* ── 8. Who can reach it ── */
{
  for (const who of ["booker", "hk", "aud", "admin"]) {
    const r = await api(who, "GET", S);
    check(`${who} can't read staff setup`, r.status === 403 || r.status === 401 || r.status === 307, String(r.status));
  }
  const o2 = await api("owner2", "GET", S);
  check("owner-2 sees only their own people", o2.status === 200 && o2.json?.employees?.length === 1 && o2.json.employees[0].name === "Off Booker" && !/Ana Booker|Juan/.test(o2.text));
  const acc = await api("admin", "GET", "/api/admin/accounts");
  check("platform admin sees no pay data", acc.status === 200 && !/base_rate|baseRate|PayRule|kiosk/.test(acc.text));
  const b = await C.booker.newPage();
  await b.goto(BASE + "/staff/settings", { waitUntil: "networkidle" });
  check("booker can't open the setup page", !/\/staff\/settings/.test(b.url()), b.url());
  await b.close();
}

/* ── 9. UI ── */
try {
  const p = await C.owner.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
  await p.locator("#app-sidebar").getByRole("button", { name: /^Staff/ }).click();
  check("owner nav: Staff ▸ Staff setup", await p.locator("#app-sidebar").getByRole("link", { name: "Staff setup" }).isVisible());
  await p.locator("#app-sidebar").getByRole("link", { name: "Staff setup" }).click();
  await p.waitForURL(/\/staff\/settings/);
  await p.getByText("Juan Cleaner").waitFor();
  const main = () => p.locator("main").innerText();
  check("people tab lists the team with rates", /Ana Booker/.test(await main()) && /₱100\.00/.test(await main()) && /No pay rate yet/.test(await main()) && /Juan Cleaner/.test(await main()));
  await p.screenshot({ path: "staff-people.png", fullPage: true });
  await p.getByRole("button", { name: "Edit Rosa Housekeeper" }).click();
  const d = p.getByRole("dialog");
  await d.getByRole("combobox").first().selectOption("DAILY");
  await d.getByPlaceholder("0.00").fill("650");
  await d.getByRole("button", { name: "Sat", exact: true }).click();
  await p.screenshot({ path: "staff-edit.png" });
  await d.getByRole("button", { name: "Save" }).click();
  await p.waitForTimeout(800);
  const rosa = (await fx("Employee")).find((e) => e.userId === "u-hk");
  check("edit dialog saves daily rate and rest days", rosa.pay_type === "DAILY" && Number(rosa.base_rate) === 650 && rosa.rest_days.join() === "0,6", JSON.stringify(rosa));
  check("notice after save", /Rosa Housekeeper saved/.test(await main()));

  await p.getByRole("tab", { name: "Pay rules" }).click();
  check("rules tab: DOLE note and rules", /DOLE/.test(await main()) && /Night differential/.test(await main()) && /× 1\.1/.test(await main()));
  const calc = p.locator("text=What does a shift pay?").locator("xpath=ancestor::section[1]");
  await p.getByLabel("Person").selectOption("");
  await p.getByLabel("Date").last().fill(`${YEAR}-12-25`);
  await p.getByLabel("Unpaid break (min)").fill("0");
  await p.getByLabel("Shift").fill("9-5");
  await p.waitForTimeout(300);
  check("calculator: 9-5 on Christmas at ₱100/h = ₱1,600", /Regular holiday \(Christmas Day\)/.test(await main()) && /₱1,600\.00/.test(await main()));
  await p.getByLabel("Shift").fill("22:00-06:00");
  await p.getByLabel("Date").last().fill(`${YEAR}-12-22`);
  await p.waitForTimeout(300);
  const night = await main();
  check("calculator: night shift shows the differential", /8 h worked, 8 h night/.test(night) && /₱880\.00/.test(night), night.match(/h worked[^\n]*\n?[^\n]*/)?.[0]);
  await p.getByLabel("Shift").fill("banana");
  check("calculator explains bad input", /start-end/.test(await main()));
  await p.screenshot({ path: "staff-rules.png", fullPage: true });
  await p.getByRole("button", { name: "Add rule" }).click();
  const rd = p.getByRole("dialog");
  await rd.getByPlaceholder("e.g. Sunday premium").fill("Saturday bonus");
  await rd.getByRole("button", { name: "Sat", exact: true }).click();
  await rd.locator('input[type="number"]').first().fill("1.2");
  await rd.getByRole("button", { name: "Save rule" }).click();
  await p.waitForTimeout(800);
  check("rule dialog adds a rule", (await fx("PayRule")).some((r) => r.name === "Saturday bonus" && r.kind === "WEEKDAY" && r.config.weekdays?.join() === "6" && Number(r.value) === 1.2));

  await p.getByRole("tab", { name: "Holidays & leave" }).click();
  check("holidays tab", /Christmas Day/.test(await main()) && /Bereavement/.test(await main()));
  await p.screenshot({ path: "staff-holidays.png", fullPage: true });
  await p.getByRole("tab", { name: "Settings" }).click();
  await p.getByText("Kiosk takes a photo at each punch").click();
  check("settings shows unsaved changes", await p.getByText("Unsaved changes").isVisible());
  await p.getByRole("button", { name: "Save settings" }).click();
  await p.waitForTimeout(800);
  check("settings saved from the page", (await fx("StaffSettings")).find((x) => x.owner_id === "owner-1").kiosk_photo === true);
  await p.screenshot({ path: "staff-settings.png", fullPage: true });
  check("no page errors", errs.length === 0, errs.join(" | "));

  const m = await (await ctxFor(U.owner, { width: 390, height: 844 })).newPage();
  await m.goto(BASE + "/staff/settings", { waitUntil: "networkidle" });
  for (const tab of ["People", "Pay rules", "Holidays & leave", "Settings"]) {
    await m.getByRole("tab", { name: tab }).click();
    await m.waitForTimeout(200);
    const o = await overflow(m);
    check(`mobile ${tab} fits`, o <= 0, String(o));
    await m.screenshot({ path: `staff-mobile-${tab.replace(/\W+/g, "")}.png`, fullPage: true });
  }
} catch (e) {
  check("UI crashed", false, e.message.split("\n")[0]);
}

console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} pass, ${results.filter((r) => r.startsWith("FAIL")).length} fail`);
await browser.close();
