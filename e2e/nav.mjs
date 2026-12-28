import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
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
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status(), json };
}
const navLabels = async (page) => page.locator("#app-sidebar nav a").allInnerTexts().then((a) => a.map((s) => s.trim()));
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_pos", value: true });
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_banquet", value: true });
for (const k of Object.keys(C)) await C[k].close();
for (const k of Object.keys(U)) C[k] = await ctxFor(U[k]);
const hdr = (p, t) => p.locator("#app-sidebar nav").getByRole("button", { name: t, exact: true });
const state = async (p) => {
  const out = {};
  for (const t of ["Bookings", "Income", "Expenses", "Add-ons", "Setup"]) out[t] = await hdr(p, t).getAttribute("aria-expanded");
  return out;
};
const inertLink = (p, label) => p.locator("#app-sidebar nav a", { hasText: label }).first().evaluate((el) => !!el.closest("[inert]"));
const p = await C.owner.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
let s = await state(p);
check("overview: every dropdown starts closed", Object.values(s).every((v) => v === "false"), JSON.stringify(s));
check("overview: Overview and Red flags stay visible", await p.locator("#app-sidebar nav a", { hasText: "Red flags" }).isVisible() && !(await inertLink(p, "Red flags")));
check("closed dropdown links can't be tabbed to (inert)", await inertLink(p, "Financials"));
const navH = await p.locator("#app-sidebar nav").evaluate((n) => n.scrollHeight);
check("sidebar fits without scrolling when closed", navH <= (await p.locator("#app-sidebar nav").evaluate((n) => n.clientHeight)), "scrollHeight " + navH);
await p.screenshot({ path: "nav-closed.png" });
await p.goto(BASE + "/dashboard/financials", { waitUntil: "networkidle" });
s = await state(p);
check("financials: Income opens by itself, others closed", s.Income === "true" && Object.entries(s).every(([k, v]) => k === "Income" || v === "false"), JSON.stringify(s));
check("financials link marked current", (await p.locator('#app-sidebar nav a[aria-current="page"]').innerText()).trim() === "Financials");
await hdr(p, "Expenses").click();
await p.waitForTimeout(300);
check("clicking Expenses opens it", (await hdr(p, "Expenses").getAttribute("aria-expanded")) === "true" && !(await inertLink(p, "Bills")));
await p.screenshot({ path: "nav-open.png" });
await hdr(p, "Income").click();
await p.waitForTimeout(300);
check("closing the current section shows a dot instead", (await hdr(p, "Income").getAttribute("aria-expanded")) === "false" && (await hdr(p, "Income").locator("span.rounded-full").count()) === 1);
await p.reload({ waitUntil: "networkidle" });
await p.waitForTimeout(300);
s = await state(p);
check("choices remembered after reload (Expenses open, Income closed)", s.Expenses === "true" && s.Income === "false", JSON.stringify(s));
await p.locator("#app-sidebar nav a", { hasText: "Bills" }).click();
await p.waitForURL(/owner\/bills/);
await p.waitForTimeout(300);
check("navigating inside an open section keeps it open", (await hdr(p, "Expenses").getAttribute("aria-expanded")) === "true");
await hdr(p, "Add-ons").click();
await p.locator("#app-sidebar nav a", { hasText: "Restaurant POS" }).click();
await p.waitForURL(/\/pos$/);
await p.waitForTimeout(300);
check("add-ons section open on POS", (await hdr(p, "Add-ons").getAttribute("aria-expanded")) === "true");
// A closed section reopens when you navigate into it another way.
await p.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
await hdr(p, "Bookings").click();
await p.waitForTimeout(200);
await p.reload({ waitUntil: "networkidle" });
await p.waitForTimeout(300);
check("closed current section stays closed after reload", (await hdr(p, "Bookings").getAttribute("aria-expanded")) === "false");
await p.locator("main").getByRole("link", { name: "Bookings page" }).first().click();
await p.waitForURL(/dashboard\/bookings/);
await p.waitForTimeout(400);
check("navigating into a closed section reopens it", (await hdr(p, "Bookings").getAttribute("aria-expanded")) === "true");
await hdr(p, "Setup").focus();
await p.keyboard.press("Enter");
check("keyboard Enter toggles a section", (await hdr(p, "Setup").getAttribute("aria-expanded")) === "true");
check("no page errors", errs.length === 0, errs.join(" | "));
await p.close();

const m = await ctxFor(U.owner, { width: 390, height: 844 });
const mp = await m.newPage();
await mp.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
await mp.getByRole("button", { name: "Open menu", exact: true }).click();
await mp.waitForTimeout(400);
check("mobile drawer: Bookings open on calendar", (await hdr(mp, "Bookings").getAttribute("aria-expanded")) === "true");
await mp.screenshot({ path: "nav-mobile.png" });
await hdr(mp, "Income").click();
await mp.locator("#app-sidebar nav a", { hasText: "Reports" }).click();
await mp.waitForURL(/reports/);
await mp.waitForTimeout(400);
check("mobile: drawer closes after picking a page", await mp.locator("#app-sidebar").evaluate((el) => el.getBoundingClientRect().right <= 0));
await m.close();

const b = await C.booker.newPage();
await b.goto(BASE + "/dashboard", { waitUntil: "networkidle" });
check("staff nav unchanged: no dropdown buttons", (await b.locator("#app-sidebar nav button[aria-expanded]").count()) === 0 && await b.locator("#app-sidebar nav a", { hasText: "Restaurant POS" }).isVisible());
await b.close();
console.log(results.join("\n"));
console.log(results.filter((x) => x.startsWith("PASS")).length + " pass, " + results.filter((x) => x.startsWith("FAIL")).length + " fail");
await browser.close();
