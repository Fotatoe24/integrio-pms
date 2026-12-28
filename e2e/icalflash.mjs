import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);

async function run(p, expectIcal) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => { if (!localStorage.getItem("integrio_user")) localStorage.setItem("integrio_user", JSON.stringify(u)); }, p);
  const page = await ctx.newPage();
  // Slow settings response makes any flash easy to catch.
  await page.route("**/api/account/settings", async (r) => { await new Promise((x) => setTimeout(x, 800)); r.continue(); });
  // Record every moment the iCal link is in the sidebar.
  await page.addInitScript(() => {
    window.__icalSeen = 0;
    new MutationObserver(() => {
      if (document.querySelector('#app-sidebar a[href="/dashboard/ical"]')) window.__icalSeen++;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const seq = ["/profile", "/dashboard/guests", "/profile", "/dashboard/bookings", "/dashboard/calendar", "/profile"];
  const presentAfterEach = [];
  for (const href of seq) {
    await page.locator(`#app-sidebar a[href="${href}"]`).first().click();
    await page.waitForURL("**" + href);
    await page.waitForTimeout(80); // right after the section switch
    presentAfterEach.push(await page.locator('#app-sidebar a[href="/dashboard/ical"]').count());
  }
  const seen = await page.evaluate(() => window.__icalSeen);
  if (expectIcal) {
    check(`${p.name}: iCal link stays put across sections`, presentAfterEach.every((n) => n === 1), presentAfterEach.join(","));
  } else {
    check(`${p.name}: iCal link never appears`, seen === 0 && presentAfterEach.every((n) => n === 0), `seen=${seen} after=${presentAfterEach.join(",")}`);
  }
  await ctx.close();
}
// Booker in an account with iCal OFF (like the screenshot), and one with it ON.
await run({ id: "u-off", name: "Off Booker", email: "off@example.com", role: "booker", owner_id: "owner-2" }, false);
await run({ id: "u-booker", name: "Ana Booker", email: "ana@example.com", role: "booker", owner_id: "owner-1" }, true);
console.log(results.join("\n"));
await browser.close();
