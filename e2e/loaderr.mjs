// Failed loads show Retry, and Retry recovers.
import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = []; const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" };
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
const t = await new SignJWT(owner).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
await ctx.addCookies([{ name: "auth-token", value: t, url: BASE }]);
await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), owner);
await fetch("http://localhost:54321/rest/v1/User?id=eq.owner-1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ inventory_enabled: true }) });
for (const [path, what, pattern] of [["/dashboard/bookings", "bookings", "/api/dashboard/bookings"], ["/dashboard/financials", "finances", "/api/dashboard/financials"], ["/dashboard/guests", "guests", "/api/dashboard/guests"], ["/dashboard/reports", "reports", "/api/dashboard/reports"], ["/dashboard", "your dashboard", "/api/dashboard/overview"], ["/inventory", "inventory", "/api/inventory"]]) {
  const p = await ctx.newPage();
  let fail = true;
  await p.route(`**${pattern}*`, (r) => (fail ? r.fulfill({ status: 500, body: '{"error":"boom"}', contentType: "application/json" }) : r.continue()));
  await p.goto(BASE + path, { waitUntil: "networkidle" });
  const alert = p.getByRole("alert").filter({ hasText: `Couldn't load ${what}` });
  check(`${path}: failed load says so`, (await alert.count()) === 1, (await p.getByRole("alert").allInnerTexts()).join(" | ").slice(0, 150));
  fail = false;
  await alert.getByRole("button", { name: "Retry" }).click().catch(() => {});
  await p.waitForLoadState("networkidle"); await p.waitForTimeout(500);
  check(`${path}: Retry recovers`, (await p.getByRole("alert").filter({ hasText: "Couldn't" }).count()) === 0);
  await p.close();
}
for (const r of results) console.log(r);
await b.close();
