import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);

async function ctxFor(p, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => { if (!localStorage.getItem("integrio_user")) localStorage.setItem("integrio_user", JSON.stringify(u)); }, p);
  return ctx;
}
const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner", owner_id: null };
const pagerText = (page) => page.locator('nav[aria-label="Pagination"] p').innerText().catch(() => "(none)");

// 1. Skeleton on a cold load (slow API), pagination, filter reset, cache on revisit.
{
  const ctx = await ctxFor(owner);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/dashboard/**", async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue().catch(() => {}); });
  await page.goto(BASE + "/dashboard/bookings");
  await page.waitForTimeout(700);
  const skel = await page.locator('[role="status"][aria-label="Loading bookings"]').count();
  check("bookings: skeleton while loading (cold)", skel === 1, "count=" + skel + " all=" + JSON.stringify(await page.locator("[role=status]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))));
  await page.screenshot({ path: "feat-skeleton.png" });
  await page.waitForSelector('nav[aria-label="Pagination"]', { timeout: 10000 });
  let t = await pagerText(page);
  check("bookings: pager shows first page", /1\s*–\s*10 of 27/.test(t), t);
  await page.getByRole("button", { name: "2", exact: true }).click();
  t = await pagerText(page);
  check("bookings: page 2", /11\s*–\s*20 of 27/.test(t), t);
  await page.getByLabel("Search bookings").fill("Guest 1");
  await page.waitForTimeout(200);
  t = await pagerText(page);
  check("bookings: filter resets to page 1", /^Showing 1/.test(t) || t === "(none)", t);
  await page.getByLabel("Search bookings").fill("");
  await page.locator('nav[aria-label="Pagination"] select').selectOption("25");
  t = await pagerText(page);
  check("bookings: 25 per page", /1\s*–\s*25 of 27/.test(t), t);
  await page.screenshot({ path: "feat-pager.png", fullPage: false });

  // Revisit with the API still slow: cached data should paint at once.
  await page.goto(BASE + "/dashboard/guests");
  await page.waitForTimeout(2200);
  await page.goto(BASE + "/dashboard/bookings");
  await page.waitForTimeout(400);
  const skel2 = await page.locator('[role="status"][aria-label="Loading bookings"]').count();
  const cards = await page.getByText("Maria Santos").count();
  check("bookings: cached revisit skips skeleton", skel2 === 0 && cards > 0, `skeleton=${skel2} rows=${cards}`);
  const keys = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("integrio:cache:")));
  check("cache keys scoped to user", keys.length > 0 && keys.every((k) => k.startsWith("integrio:cache:owner-1:")), keys.join(", "));

  // Guests pager
  await page.goto(BASE + "/dashboard/guests");
  await page.waitForSelector('nav[aria-label="Pagination"]', { timeout: 10000 }).catch(() => {});
  t = await pagerText(page);
  check("guests: pager", /of 27 guests/.test(t), t);

  // Logout clears cache
  await page.unroute("**/api/dashboard/**");
  await page.evaluate(async () => { const m = await import("/_next/static/chunks/" + "x").catch(() => null); return m; });
  await page.locator('button[aria-label="Sign out"]').click();
  await page.waitForURL(/\/login/, { timeout: 10000 });
  const left = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("integrio:cache:")).length);
  check("logout clears cache", left === 0, `left=${left}`);
  check("no page errors (owner dashboard)", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}

// 2. Owner area pages.
{
  const ctx = await ctxFor(owner);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const [path, re] of [["/owner/bookings", /of 27 bookings/], ["/owner/payments", /of 54 payments/]]) {
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const t = await pagerText(page);
    check(`${path}: pager`, re.test(t), t);
  }
  await page.goto(BASE + "/owner/bookings", { waitUntil: "networkidle" });
  await page.screenshot({ path: "feat-owner-bookings.png" });
  check("no page errors (owner area)", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}

// 3. Auditor tabs.
{
  const ctx = await ctxFor({ id: "u-aud", name: "Ben Auditor", email: "ben@example.com", role: "auditor", owner_id: "owner-1" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "/auditor", { waitUntil: "networkidle" });
  for (const tab of ["Payments", "Bookings"]) {
    await page.getByRole("button", { name: tab, exact: true }).first().click();
    await page.waitForTimeout(300);
    const t = await pagerText(page);
    check(`auditor ${tab}: pager`, /^Showing 1/.test(t), t);
  }
  await page.screenshot({ path: "feat-auditor.png" });
  check("no page errors (auditor)", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}

// 4. Mobile pager fits.
{
  const ctx = await ctxFor(owner, { width: 390, height: 844 });
  const page = await ctx.newPage();
  await page.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
  await page.locator('nav[aria-label="Pagination"]').scrollIntoViewIfNeeded();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("mobile: no horizontal overflow with pager", over <= 0, `overflow=${over}`);
  await page.locator('nav[aria-label="Pagination"]').screenshot({ path: "feat-pager-mobile.png" });
  await ctx.close();
}
console.log(results.join("\n"));
await browser.close();
