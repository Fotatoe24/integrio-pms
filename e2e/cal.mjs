import { chromium } from "playwright-core";
import { SignJWT } from "jose";
import fs from "fs";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
async function ctxFor(p, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true, ...opts });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  return ctx;
}
const booker = { id: "u-booker", name: "Ana Booker", email: "a@x.com", role: "booker", owner_id: "owner-1" };
const owner = { id: "owner-1", name: "Louis Owner", email: "o@x.com", role: "owner", owner_id: null };

const ctx = await ctxFor(booker);
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
await page.waitForTimeout(600);
await page.screenshot({ path: "cal-light.png" });
check("one heading", await page.locator("h1").count() === 1, String(await page.locator("h1").count()));
const cards = page.locator(".ec-card");
check("booking cards render", await cards.count() > 5, String(await cards.count()));
check("day stay card", await page.getByRole("button", { name: /^Daisy Day/ }).count() === 1);
check("night stay card", await page.getByRole("button", { name: /^Nico Night/ }).count() === 1);
check("cancelled booking hidden", await page.getByRole("button", { name: /^Ana Lim/ }).count() === 0);
check("paid / unpaid dots", (await page.locator(".ec-card .pay.due").count()) > 0 && (await page.locator(".ec-card .pay:not(.due)").count()) > 0);
check("cleaning markers", await page.locator(".ec-clean").count() > 0, `${await page.locator(".ec-clean.done").count()} done, ${await page.locator(".ec-clean:not(.done)").count()} due`);
check("Fri–Sun columns shaded", await page.locator(".ec-dh.peak").count() >= 12);
check("today highlighted", await page.locator(".ec-dh.today").count() === 1);
const vis = await page.evaluate(() => { const w = document.querySelector(".ec-grid-wrap"), t = document.querySelector(".ec-dh.today"); const a = w.getBoundingClientRect(), b = t.getBoundingClientRect(); return { scrolled: w.scrollLeft, inView: b.left >= a.left && b.right <= a.right }; });
check("grid opens scrolled to today", vis.inView && vis.scrolled > 0, JSON.stringify(vis));
check("at most one 'due' marker per unit", await page.locator(".ec-clean:not(.done)").count() <= 3, String(await page.locator(".ec-clean:not(.done)").count()));
check("loaded time shown", /Loaded/.test(await page.locator(".ec-loaded").innerText().catch(() => "")));
// Day + Night on same date for Garden Studio stack in different lanes
const tops = await page.evaluate(() => {
  const g = (n) => [...document.querySelectorAll(".ec-card")].find((c) => c.getAttribute("aria-label")?.startsWith(n));
  const a = g("Daisy Day"), b = g("Nico Night");
  return a && b ? [a.getBoundingClientRect().top, b.getBoundingClientRect().top, a.getBoundingClientRect().left, b.getBoundingClientRect().left] : null;
});
check("same-day stays stack, don't overlap", tops && tops[2] === tops[3] && tops[0] !== tops[1], JSON.stringify(tops));

// details modal
await page.getByRole("button", { name: /^Maria Santos/ }).click();
const dlg = page.getByRole("dialog", { name: /Booking for Maria Santos/ });
check("details open on click", await dlg.isVisible());
const dtext = await dlg.innerText();
check("details show money", /Total[\s\S]*₱3,200/.test(dtext) && /Balance/.test(dtext), dtext.replace(/\n/g, " | ").slice(0, 200));
await page.screenshot({ path: "cal-modal.png" });
await page.keyboard.press("Escape");
check("Escape closes details", await dlg.count() === 0);

// month navigation via URL
await page.getByRole("button", { name: "Next month" }).click();
await page.waitForTimeout(400);
const next = new Date(); next.setDate(1); next.setMonth(next.getMonth() + 1);
const want = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
check("next month goes in the URL", page.url().includes("month=" + want), page.url());
check("month label changes", (await page.locator(".ec-month").innerText()).includes(next.toLocaleDateString("en-PH", { month: "long" })));
await page.reload({ waitUntil: "networkidle" });
check("reload keeps the month", (await page.locator(".ec-month").innerText()).includes(next.toLocaleDateString("en-PH", { month: "long" })));
await page.getByRole("button", { name: "Today" }).click();
await page.waitForTimeout(400);
const cur = new Date(); const curP = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`;
check("Today returns", page.url().includes("month=" + curP) && await page.locator(".ec-dh.today").count() === 1, page.url());

// search
await page.getByLabel("Find unit").fill("garden");
check("search filters units", (await page.locator(".ec-count").innerText()) === "1 of 3 units");
await page.getByLabel("Find unit").fill("zzz");
check("no-match message", await page.getByText("No unit matches").isVisible());
await page.getByLabel("Find unit").fill("");

// filters
const before = await cards.count();
await page.getByRole("button", { name: /Filters/ }).click();
await page.getByRole("dialog", { name: "Filters" }).getByLabel(/Airbnb/).uncheck();
const afterAirbnb = await cards.count();
check("platform filter hides Airbnb", afterAirbnb < before && await page.getByRole("button", { name: /^Maria Santos/ }).count() === 0, `${before} → ${afterAirbnb}`);
await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Unpaid" }).click();
check("unpaid filter", await page.locator(".ec-card .pay:not(.due)").count() === 0);
await page.getByRole("dialog", { name: "Filters" }).getByLabel("Show cleaning").uncheck();
check("cleaning can be hidden", await page.locator(".ec-clean").count() === 0);
check("filter count on button", /Filters · 3/.test(await page.getByRole("button", { name: /Filters/ }).innerText()));
await page.getByRole("button", { name: "Clear filters" }).click();
check("clear filters restores", await cards.count() === before);
await page.getByRole("button", { name: "Done" }).click();

// export
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Export/ }).click()]);
const csv = fs.readFileSync(await dl.path(), "utf8");
check("CSV export", /^\ufeff"Unit","Guest"/.test(csv) && csv.split("\r\n").length > 3, `${dl.suggestedFilename()} ${csv.split("\r\n").length - 1} rows`);

// week view
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sun = new Date(); sun.setHours(0, 0, 0, 0); sun.setDate(sun.getDate() - sun.getDay());
await page.getByRole("button", { name: "Week", exact: true }).click();
await page.waitForTimeout(500);
check("week: URL has this week", page.url().includes("view=week") && page.url().includes("week=" + ymd(sun)) && !page.url().includes("month="), page.url());
check("week: 7 day columns", await page.locator(".ec-dh").count() === 7, String(await page.locator(".ec-dh").count()));
check("week: today highlighted", await page.locator(".ec-dh.today").count() === 1);
check("week: range label", /^[A-Z][a-z]{2} \d{1,2}(, \d{4})? – ([A-Z][a-z]{2} )?\d{1,2}, \d{4}$/.test(await page.locator(".ec-month").innerText()), await page.locator(".ec-month").innerText());
check("week: Month/Week state", (await page.getByRole("button", { name: "Week", exact: true }).getAttribute("aria-pressed")) === "true");
const fit = await page.evaluate(() => { const w = document.querySelector(".ec-grid-wrap"); return w.scrollWidth - w.clientWidth; });
check("week: fits without sideways scroll on desktop", fit <= 1, "overflow=" + fit);
const colW = await page.locator(".ec-dh").first().evaluate((e) => e.getBoundingClientRect().width);
check("week: wide columns", colW >= 90, String(Math.round(colW)) + "px");
check("week: cards show", await page.locator(".ec-card").count() > 0, String(await page.locator(".ec-card").count()));
await page.screenshot({ path: "cal-week.png" });
await page.getByRole("button", { name: "Next week" }).click();
await page.waitForTimeout(400);
const nextSun = new Date(sun); nextSun.setDate(nextSun.getDate() + 7);
check("week: next week", page.url().includes("week=" + ymd(nextSun)), page.url());
await page.reload({ waitUntil: "networkidle" });
check("week: reload keeps week view", await page.locator(".ec-dh").count() === 7 && page.url().includes("week=" + ymd(nextSun)));
const [wdl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Export/ }).click()]);
check("week: export file name", wdl.suggestedFilename() === `calendar-week-${ymd(nextSun)}.csv`, wdl.suggestedFilename());
await page.getByRole("button", { name: "Today" }).click();
await page.waitForTimeout(400);
check("week: Today returns to this week", page.url().includes("week=" + ymd(sun)) && await page.locator(".ec-dh.today").count() === 1, page.url());
await page.getByRole("button", { name: "Month", exact: true }).click();
await page.waitForTimeout(400);
check("back to month view", !page.url().includes("view=week") && page.url().includes("month=" + ymd(sun).slice(0, 7)) && await page.locator(".ec-dh").count() >= 28, page.url());

// dark
await page.evaluate(() => document.documentElement.classList.add("dark"));
await page.waitForTimeout(200);
await page.screenshot({ path: "cal-dark.png" });
check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
await ctx.close();

// owner page uses same calendar with owner links
const oc = await ctxFor(owner);
const op = await oc.newPage();
await op.goto(BASE + "/owner/calendar", { waitUntil: "networkidle" });
check("owner calendar renders", await op.locator(".ec-card").count() > 5);
check("owner link goes to owner bookings", (await op.getByRole("link", { name: "Bookings page" }).first().getAttribute("href")) === "/owner/bookings");
await oc.close();

// mobile
const mc = await ctxFor(booker, { viewport: { width: 390, height: 844 } });
const mp = await mc.newPage();
await mp.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
await mp.waitForTimeout(400);
const over = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
check("mobile: page doesn't scroll sideways", over <= 0, "overflow=" + over);
await mp.screenshot({ path: "cal-mobile.png" });
await mp.getByRole("button", { name: "Week", exact: true }).click();
await mp.waitForTimeout(500);
const overW = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
check("mobile week: page doesn't scroll sideways", overW <= 0, "overflow=" + overW);
const todayVis = await mp.evaluate(() => { const w = document.querySelector(".ec-grid-wrap"), t = document.querySelector(".ec-dh.today"); const a = w.getBoundingClientRect(), b = t.getBoundingClientRect(); return b.left >= a.left - 1 && b.right <= a.right + 1; });
check("mobile week: today in view", todayVis);
await mp.screenshot({ path: "cal-week-mobile.png" });
await mc.close();
console.log(results.join("\n"));
await browser.close();
