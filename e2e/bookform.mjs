// Booking form: live availability, Save blocked on a clash, Manila dates, phone layout.
import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" };
async function ctxFor(p, viewport) {
  const ctx = await browser.newContext({ viewport });
  const token = await new SignJWT(p).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  return ctx;
}
const errors = [];
try {
  const ctx = await ctxFor(owner, { width: 1280, height: 900 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const post = async (url, data) => { const r = await ctx.request.post(BASE + url, { data, failOnStatusCode: false }); return { status: r.status(), json: await r.json().catch(() => null) }; };

  /* API */
  const anon = await browser.newContext();
  check("availability: signed out → 401", (await anon.request.post(BASE + "/api/bookings/availability", { data: {}, failOnStatusCode: false })).status() === 401);
  const free = await post("/api/bookings/availability", { propertyId: "p1", checkIn: "2027-06-10T00:00:00.000Z", checkOut: "2027-06-10T12:00:00.000Z", stayType: "Day (Short) 8AM-8PM" });
  check("availability: free stay", free.status === 200 && free.json?.available === true && /is free for Day \(Short\)/.test(free.json.message), JSON.stringify(free.json));
  check("availability: bad dates → 400", (await post("/api/bookings/availability", { propertyId: "p1", checkIn: "2027-06-10T12:00:00Z", checkOut: "2027-06-10T00:00:00Z" })).status === 400);
  check("availability: another account's unit → 404", (await post("/api/bookings/availability", { propertyId: "p-other", checkIn: "2027-06-10T00:00:00Z", checkOut: "2027-06-10T12:00:00Z" })).status === 404);

  /* New booking, desktop */
  await page.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New booking" }).first().click();
  const dlg = page.getByRole("dialog", { name: "New booking" });
  check("form opens as a dialog", await dlg.isVisible());
  for (const s of ["Stay", "Guest", "Payment"]) check(`form section: ${s}`, (await dlg.getByRole("heading", { name: s }).count()) === 1);
  const save = dlg.getByRole("button", { name: "Create booking" });
  check("Save off before dates are picked", await save.isDisabled());
  await dlg.getByLabel("Check-in date").fill("2027-06-12");
  check("check-out follows check-in for a day stay", (await dlg.getByLabel("Check-out date").inputValue()) === "2027-06-12");
  const panel = dlg.getByRole("status").filter({ hasText: /free|Checking|taken|Fully/ });
  await page.waitForFunction(() => /is free for/.test(document.querySelector('[role=dialog]')?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  check("live availability says the unit is free", /is free for Day \(Short\) on Sat, Jun 12/.test(await dlg.innerText()), (await panel.first().innerText().catch(() => "")));
  await dlg.getByLabel("Guest name").fill("Form Tester");
  await dlg.getByRole("button", { name: /Down payment/ }).count();
  check("Save on once free and named", await save.isEnabled());
  await save.click();
  await page.waitForTimeout(800);
  check("saved: toast names the guest", /Booked Form Tester/.test(await page.locator("[role=status], [role=alert]").allInnerTexts().then((a) => a.join(" "))));
  check("saved: dialog closed", (await page.getByRole("dialog").count()) === 0);

  /* A clash is shown before submit, and Save stays off */
  await page.getByRole("button", { name: "New booking" }).first().click();
  const dlg2 = page.getByRole("dialog", { name: "New booking" });
  await dlg2.getByText("Day (Long)", { exact: true }).click();
  await dlg2.getByLabel("Check-in date").fill("2027-06-12");
  check("check-out moves to next day for a long stay", (await dlg2.getByLabel("Check-out date").inputValue()) === "2027-06-13");
  await dlg2.getByLabel("Guest name").fill("Clash Tester");
  await page.waitForFunction(() => /Fully booked/.test(document.querySelector('[role=dialog]')?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  const t2 = await dlg2.innerText();
  check("clash shown before submit, naming the guest", /Fully booked: clashes with Form Tester/.test(t2), t2.slice(0, 300));
  check("Save off while the unit is taken", await dlg2.getByRole("button", { name: "Create booking" }).isDisabled());
  check("footer says why", /This unit is taken for these dates/.test(t2));
  const nightBtn = dlg2.getByRole("button", { name: /^Night \(Short\)/ });
  check("suggests the stay type that's still open", (await nightBtn.count()) === 1, t2.match(/Still open[^\n]*\n[^\n]*/)?.[0]);
  const otherUnit = dlg2.getByRole("button", { name: / →$/ });
  check("suggests other free units", (await otherUnit.count()) > 0);
  await nightBtn.click();
  await page.waitForFunction(() => /is free for Night/.test(document.querySelector('[role=dialog]')?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  check("picking the open stay clears the clash", await dlg2.getByRole("button", { name: "Create booking" }).isEnabled());
  // Closing with changes asks first.
  await page.keyboard.press("Escape");
  const discard = page.getByRole("dialog", { name: "Discard this booking?" });
  check("closing with changes asks to discard", await discard.isVisible().catch(() => false));
  await discard.getByRole("button", { name: "Discard" }).click();
  await page.waitForTimeout(300);
  check("discard closes the form", (await page.getByRole("dialog").count()) === 0);

  /* Edit shows Manila dates and times */
  await page.getByLabel("Search bookings").fill("Form Tester");
  await page.waitForTimeout(300);
  const card = page.getByRole("article", { name: /Form Tester/ });
  check("card shows the stay type with Manila times", /Day \(Short\)[\s\S]*Sat, Jun 12, 8:00 AM → Sat, Jun 12, 8:00 PM\s*Manila time/.test(await card.innerText()), (await card.innerText()).slice(0, 200));
  await card.getByRole("button", { name: "Edit Form Tester's booking" }).click();
  const ed = page.getByRole("dialog", { name: "Edit Form Tester's booking" });
  check("edit: dates in Manila", (await ed.getByLabel("Check-in date").inputValue()) === "2027-06-12" && (await ed.getByLabel("Check-out date").inputValue()) === "2027-06-12");
  await page.waitForFunction(() => /is free for/.test(document.querySelector('[role=dialog]')?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  check("edit: a booking doesn't clash with itself", await ed.getByRole("button", { name: "Save changes" }).isEnabled());
  await ed.getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(300);
  check("close without changes doesn't ask", (await page.getByRole("dialog").count()) === 0);

  /* Status: cancelling asks first */
  await card.getByLabel("Status for Form Tester").selectOption("CANCELLED");
  const cx = page.getByRole("dialog", { name: "Cancel Form Tester's booking?" });
  check("cancel asks first", await cx.isVisible().catch(() => false));
  await cx.getByRole("button", { name: "Keep booking" }).click();

  /* Phone */
  const m = await ctxFor(owner, { width: 375, height: 740 });
  const mp = await m.newPage();
  mp.on("pageerror", (e) => errors.push(e.message));
  await mp.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
  const over = () => mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("phone: list has no sideways scroll", (await over()) <= 0, String(await over()));
  const small = await mp.evaluate(() =>
    [...document.querySelectorAll("main button, main select, main a, main input")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest("nav[aria-label=Pagination]") && !el.closest("details summary") && el.getAttribute("type") !== "checkbox"; })
      .filter((el) => el.getBoundingClientRect().height < 43.5)
      .map((el) => `${el.tagName}:${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 25)}:${Math.round(el.getBoundingClientRect().height)}`));
  check("phone: tap targets at least 44px", small.length === 0, small.slice(0, 6).join(" | "));
  await mp.getByRole("button", { name: "New booking" }).first().click();
  const md = mp.getByRole("dialog", { name: "New booking" });
  const box = await md.boundingBox();
  check("phone: dialog fits the screen", box && box.width <= 375 && box.x >= 0, JSON.stringify(box));
  check("phone: no sideways scroll with the form open", (await over()) <= 0);
  const cols = await md.getByLabel("Check-in date").boundingBox();
  check("phone: form fields one per row", cols && cols.width > 300, String(cols?.width));
  await m.close();
  await ctx.close();
} catch (e) {
  check("suite ran", false, String(e).slice(0, 300));
}
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
for (const r of results) console.log(r);
await browser.close();
