import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
async function ctxFor(p, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => { if (!localStorage.getItem("integrio_user")) localStorage.setItem("integrio_user", JSON.stringify(u)); }, p);
  return ctx;
}
const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner", owner_id: null };
const admin = { id: "admin-1", name: "Platform Admin", email: "admin@example.com", role: "SUPER_ADMIN", owner_id: null };

async function ownerSees() {
  const ctx = await ctxFor(owner);
  const page = await ctx.newPage();
  await page.goto(BASE + "/owner", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const text = await page.locator("main").innerText();
  await page.screenshot({ path: "ownerdash.png", fullPage: true });
  await ctx.close();
  return text;
}
async function adminToggle(expectOnAfter) {
  const ctx = await ctxFor(admin);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "/admin/accounts", { waitUntil: "networkidle" });
  const sw = page.getByRole("switch", { name: "Commissions for Louis Owner" });
  await sw.click();
  await page.waitForTimeout(700);
  const state = await sw.getAttribute("aria-checked");
  await page.screenshot({ path: "admin-accounts.png" });
  await ctx.close();
  return { state, errors };
}

let t = await ownerSees();
check("default: owner sees no commission section", !/commission/i.test(t));

let r = await adminToggle(true);
check("admin switches commissions ON", r.state === "true", r.state);
t = await ownerSees();
check("owner now sees the leaderboard", /Commission leaderboard/.test(t));
check("bookings matched by typed name (Ana: 14)", /Ana Booker[\s\S]{0,80}14 bookings/.test(t), (t.match(/Ana Booker[^\n]*\n[^\n]*\n?[^\n]*/) || [""])[0].replace(/\n/g, " | "));
check("owner's own typed name matched (5)", /5 bookings/.test(t));

r = await adminToggle(false);
check("admin switches commissions OFF", r.state === "false", r.state);
t = await ownerSees();
check("owner no longer sees it", !/commission/i.test(t));
check("no page errors on admin", r.errors.length === 0, r.errors.join(" | "));

{
  const ctx = await ctxFor(admin);
  const p1 = await ctx.request.get(BASE + "/api/admin/commissions");
  check("admin earnings API is gone", p1.status() === 404, String(p1.status()));
  const page = await ctx.newPage();
  const resp = await page.goto(BASE + "/admin/commissions");
  check("admin earnings page is gone", resp.status() === 404, String(resp.status()));
  check("no Commissions item in admin menu", (await page.goto(BASE + "/admin", { waitUntil: "networkidle" }), await page.locator('#app-sidebar a[href="/admin/commissions"]').count()) === 0);
  const ownerCtx = await ctxFor(owner);
  const toggleAsOwner = await ownerCtx.request.patch(BASE + "/api/admin/accounts", { data: { id: "owner-1", action: "set_commission", value: true } });
  check("owner can't flip the switch", toggleAsOwner.status() === 403, String(toggleAsOwner.status()));
  const settingsPatch = await ownerCtx.request.patch(BASE + "/api/account/settings", { data: { commissionEnabled: true } });
  check("owner settings API ignores commission", settingsPatch.status() === 400, String(settingsPatch.status()));
  await ownerCtx.close();
  const m = await ctxFor(admin, { width: 390, height: 844 });
  const mp = await m.newPage();
  await mp.goto(BASE + "/admin/accounts", { waitUntil: "networkidle" });
  const over = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("admin accounts fits on mobile", over <= 0, `overflow=${over}`);
  await mp.screenshot({ path: "admin-accounts-mobile.png" });
  await m.close();
  await ctx.close();
}
console.log(results.join("\n"));
await browser.close();
