// Clash warnings on the Bookings page and the calendar (2026-12-28).
import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const MOCK = "http://localhost:54321";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
async function ctxFor(p, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  return ctx;
}
const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner", owner_id: null };
const fx = async (t) => (await (await fetch(`${MOCK}/__fixtures/${t}`)).json());

// An Airbnb import on top of Liza Cruz's stay (p3).
const liza = (await fx("Booking")).find((b) => b.guestName === "Liza Cruz");
const mid = new Date(Date.parse(liza.checkIn) + 86_400_000).toISOString();
await fetch(`${MOCK}/rest/v1/Booking`, {
  method: "POST", headers: { "content-type": "application/json", Prefer: "return=representation" },
  body: JSON.stringify({ id: "air-1", propertyId: "p3", guestName: "Airbnb Guest", checkIn: mid, checkOut: liza.checkOut, stayType: null, status: "CONFIRMED", source: "AIRBNB", platform: "Airbnb", guestCount: 1, totalFee: 0, Property: { name: "City Suite 21F" }, Payment: [] }),
});

const ctx = await ctxFor(owner);
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
await page.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
const banner = page.getByRole("alert").filter({ hasText: "overlap on the same unit" });
check("bookings: banner names the clashes", (await banner.count()) === 1, await banner.innerText().catch(() => "none"));
const text = await banner.innerText().catch(() => "");
check("bookings: banner lists the Airbnb pair", /Liza Cruz and Airbnb Guest/.test(text), text);
check("bookings: banner lists the fixture pair", /Maria Santos and Grace Uy/.test(text), text);
const lizaCard = page.locator("article", { hasText: "Liza Cruz" }).first();
check("bookings: card has a Clash tag", (await lizaCard.getByText("Clash", { exact: true }).count()) === 1);
const lizaText = await lizaCard.innerText();
check("bookings: card says what it overlaps", /Double-booked\./.test(lizaText) && /Airbnb Guest \(Airbnb sync,/.test(lizaText) && /Move or cancel one of them/.test(lizaText), lizaText.slice(0, 300));
check("bookings: clean cards have no tag", (await page.locator("article", { hasText: "Mark Tan" }).getByText("Clash", { exact: true }).count()) === 0);
await banner.getByRole("button", { name: "Show only these" }).click();
await page.waitForTimeout(300);
const shown = await page.locator("article").count();
const tagged = await page.locator("article", { has: page.getByText("Clash", { exact: true }) }).count();
check("bookings: 'Show only these' shows only clashing bookings", shown >= 4 && tagged === shown, `${shown} shown, ${tagged} tagged`);
check("bookings: Clear filters is offered", (await page.getByRole("button", { name: /Clear filters/ }).count()) > 0);
await page.getByRole("button", { name: "Show all bookings" }).click();
await page.waitForTimeout(300);
check("bookings: back to all", (await page.locator("article").count()) > shown);
await page.screenshot({ path: "clash-bookings.png" });

await page.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
await page.waitForTimeout(500);
check("calendar: note at the top", (await page.locator(".ec-clash-note[role=alert]").count()) === 1);
const clashCards = page.locator(".ec-card.clash");
const n = await clashCards.count();
check("calendar: clashing stays outlined", n >= 2, String(n));
const lizaBar = page.locator(".ec-card.clash", { hasText: "Liza Cruz" }).first();
check("calendar: bar's label says it clashes", /clashes with .*Airbnb Guest/.test((await lizaBar.getAttribute("aria-label")) ?? ""), await lizaBar.getAttribute("aria-label"));
await lizaBar.click();
check("calendar: details say double-booked", /Double-booked/.test(await page.getByRole("dialog").innerText()));
await page.screenshot({ path: "clash-calendar.png" });
await page.keyboard.press("Escape");

// Cancelling the Airbnb one clears its warnings.
const res = await ctx.request.patch(BASE + "/api/bookings", { data: { id: "air-1", status: "CANCELLED" } });
check("cancel the Airbnb booking", res.status() === 200, String(res.status()));
await page.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
const after = await page.getByRole("alert").filter({ hasText: "overlap on the same unit" }).innerText().catch(() => "");
check("after cancelling: the Airbnb pair is gone, the others stay", !/Airbnb Guest/.test(after) && /Maria Santos and Grace Uy/.test(after), after);

// Phone: banner and card fit.
const phone = await ctxFor(owner, { width: 390, height: 844 });
const pp = await phone.newPage();
await pp.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
const sw = await pp.evaluate(() => document.documentElement.scrollWidth);
check("phone: no sideways scroll", sw <= 390, String(sw));
await pp.screenshot({ path: "clash-phone.png", fullPage: false });
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
