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
const fx = async (t) => (await (await fetch("http://localhost:54321/__fixtures/" + t)).json());
const mode = process.argv[2] || "";
const p = await C.admin.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
let native = 0; p.on("dialog", (d) => { native++; d.dismiss(); });
await p.goto(BASE + "/admin/accounts", { waitUntil: "networkidle" });
await p.getByText("Louis Owner").first().waitFor();
const sw = (f) => p.getByRole("switch", { name: `${f} for Louis Owner` });

if (mode === "nocols") {
  const before = await sw("Staffing").getAttribute("aria-checked");
  await sw("Staffing").click(); await p.waitForTimeout(900);
  check("failed save puts the switch back", (await sw("Staffing").getAttribute("aria-checked")) === before, before);
  const t = (await p.locator("[role=alert], [role=status]").allInnerTexts()).join(" ");
  check("failed save explains in a toast", /20261223_staffing\.sql/.test(t), t);
} else {
  check("six labelled feature switches", (await p.getByRole("switch", { name: /for Louis Owner$/ }).count()) === 6);
  for (const s of ["iCal", "Commission", "POS", "Banquets", "Inventory", "Staffing"]) {
    check(`visible label ${s}`, (await sw(s === "iCal" ? "iCal sync" : s === "Commission" ? "Commissions" : s === "POS" ? "Restaurant POS" : s).innerText()).trim() === s);
  }
  const was = await sw("Inventory").getAttribute("aria-checked");
  await sw("Inventory").click();
  check("switch flips at once", (await sw("Inventory").getAttribute("aria-checked")) !== was);
  await p.waitForTimeout(800);
  const owner = (await fx("User")).find((u) => u.id === "owner-1");
  check("switch saved", String(owner.inventory_enabled) === String(was !== "true"), String(owner.inventory_enabled));
  check("toast confirms", /Inventory (on|off) for Louis Owner/.test(await p.getByRole("status").innerText()));
  check("counter shows features on", /Features · \d of 6 on/i.test(await p.locator("main").innerText()));

  // Staff expand
  await p.locator("main li", { hasText: "Louis Owner" }).first().getByRole("button", { name: "Staff" }).click();
  check("staff list opens", /Ana Booker/.test(await p.locator("main").innerText()));

  // Suspend via in-app dialog
  const row = p.locator("main li", { hasText: "Louis Owner" }).first();
  await row.getByRole("button", { name: "Suspend" }).click();
  const d = p.getByRole("dialog");
  check("suspend opens a dialog", await d.isVisible());
  await d.getByRole("button", { name: "Cancel" }).click();
  check("cancel keeps it active", ((await fx("User")).find((u) => u.id === "owner-1")).status !== "suspended");
  await row.getByRole("button", { name: "Suspend" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Suspend account" }).click();
  await p.waitForTimeout(800);
  check("suspend saved", ((await fx("User")).find((u) => u.id === "owner-1")).status === "suspended");
  await p.getByRole("button", { name: /^Suspended/ }).click();
  const list = await p.locator("main ul").first().innerText();
  await p.screenshot({ path: "adminux-suspended.png" }); check("suspended filter narrows the list", /Louis Owner/.test(list) && (await p.locator("main ul").first().getByRole("button", { name: "Suspend", exact: true }).count()) === 0 && (await p.locator("main ul").first().getByRole("button", { name: "Reactivate" }).count()) >= 1);
  await p.getByRole("button", { name: /^All/ }).click();
  await p.locator("main li", { hasText: "Louis Owner" }).first().getByRole("button", { name: "Reactivate" }).click();
  await p.waitForTimeout(800);
  check("reactivate saved", ((await fx("User")).find((u) => u.id === "owner-1")).status === "active");

  for (const [w, name] of [[1920, "xl"], [1280, "lg"], [820, "md"], [390, "sm"]]) {
    await p.setViewportSize({ width: w, height: 1000 });
    await p.waitForTimeout(250);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`accounts fits at ${w}px`, over <= 0, "overflow=" + over);
    await p.screenshot({ path: `adminux-accounts-${name}.png`, fullPage: true });
  }

  // Overview
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.goto(BASE + "/admin", { waitUntil: "networkidle" });
  await p.getByText("Features in use").waitFor();
  check("overview shows feature use", (await p.getByRole("meter").count()) === 6);
  await p.screenshot({ path: "adminux-overview.png", fullPage: true });

  // Users
  await p.goto(BASE + "/admin/users", { waitUntil: "networkidle" });
  await p.getByText("Ana Booker").first().waitFor();
  const r = p.locator("tr", { hasText: "Ana Booker" });
  await r.getByRole("button", { name: "Revoke" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Revoke access" }).click();
  await p.waitForTimeout(800);
  check("revoke via dialog saved", ((await fx("User")).find((u) => u.id === "u-booker")).status === "revoked");
  check("revoke toast", /Access revoked for Ana Booker/.test(await p.getByRole("status").innerText()));
  await p.getByRole("button", { name: /^Revoked/ }).click();
  check("revoked filter", (await p.locator("tbody tr").count()) >= 1 && /Ana Booker/.test(await p.locator("tbody").innerText()));
  await p.getByRole("button", { name: /^All/ }).click();
  await p.locator("tr", { hasText: "Ana Booker" }).getByRole("button", { name: "Restore" }).click();
  await p.waitForTimeout(800);
  await p.locator("tr", { hasText: "Ana Booker" }).getByRole("button", { name: "Reset" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Reset password" }).click();
  await p.waitForTimeout(800);
  check("reset shows temp password", /Temporary password for Ana Booker/.test(await p.locator("main").innerText()));
  await p.screenshot({ path: "adminux-users.png", fullPage: true });
  await p.setViewportSize({ width: 390, height: 900 });
  await p.waitForTimeout(250);
  check("users fits at 390px (table scrolls inside its card)", (await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
  check("no native confirm pop-ups", native === 0, String(native));
}
check("no page errors", errs.length === 0, errs.join(" | "));
console.log(results.join("\n"));
await browser.close();
