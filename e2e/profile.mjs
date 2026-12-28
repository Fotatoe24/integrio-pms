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
// A real 64x48 PNG made in the browser, so the crop/shrink path runs.
async function makePng(page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 64; c.height = 48;
    const x = c.getContext("2d"); x.fillStyle = "#2cb5b0"; x.fillRect(0, 0, 64, 48); x.fillStyle = "#1a2744"; x.fillRect(16, 8, 32, 32);
    return c.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(b64, "base64");
}

const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner", owner_id: null };
{
  const ctx = await ctxFor(owner);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "/profile", { waitUntil: "networkidle" });
  check("profile loads with name", (await page.locator("#name").inputValue()) === "Louis Owner");
  check("email is read-only", await page.locator("#email").isDisabled());
  check("save disabled until changed", await page.getByRole("button", { name: "Save changes" }).isDisabled());
  await page.screenshot({ path: "prof-desktop.png", fullPage: true });

  await page.locator("#phone").fill("abc");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(600);
  check("invalid phone rejected", (await page.getByRole("alert").allInnerTexts()).join(" ").includes("valid phone"));

  await page.locator("#name").fill("Louis O. Owner");
  await page.locator("#phone").fill("0917 123 4567");
  await page.getByRole("radio", { name: "Colour #4a90e2" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(800);
  check("info saved", (await page.getByRole("status").allInnerTexts()).join(" ").includes("Saved"));
  const side = await page.locator("#app-sidebar").innerText();
  check("sidebar name updates without reload", side.includes("Louis O. Owner"));

  await page.locator('input[type="file"]').setInputFiles({ name: "me.png", mimeType: "image/png", buffer: await makePng(page) });
  await page.waitForTimeout(1500);
  const msg = (await page.getByRole("status").allInnerTexts()).join(" ") + (await page.getByRole("alert").allInnerTexts()).join(" ");
  check("photo uploads", msg.includes("Photo updated"), msg);
  const imgs = await page.locator('#app-sidebar img[src*="avatars"]').count();
  check("sidebar shows the photo", imgs === 1);
  check("remove photo offered", (await page.getByRole("button", { name: "Remove photo" }).count()) === 1);
  await page.getByRole("button", { name: "Remove photo" }).click();
  await page.waitForTimeout(800);
  check("photo removed", (await page.locator('#app-sidebar img[src*="avatars"]').count()) === 0);

  await page.getByRole("radio", { name: "Dark" }).click();
  await page.waitForTimeout(300);
  check("dark theme applies", await page.evaluate(() => document.documentElement.classList.contains("dark")));
  await page.screenshot({ path: "prof-dark.png", fullPage: true });
  await page.getByRole("radio", { name: "Light" }).click();

  await page.locator("#current").fill("whatever1");
  await page.locator("#new").fill("newpass123");
  await page.locator("#confirm").fill("newpass124");
  await page.getByRole("button", { name: "Change password" }).click();
  check("password mismatch caught", (await page.getByRole("alert").allInnerTexts()).join(" ").includes("don't match"));
  await page.getByRole("button", { name: "Show password" }).first().click();
  check("show password toggles", (await page.locator("#current").getAttribute("type")) === "text");

  const reload = await page.reload({ waitUntil: "networkidle" }).then(() => page.locator("#name").inputValue());
  check("changes persist after reload", reload === "Louis O. Owner", reload);
  check("settings link visible for owner", (await page.locator('#app-sidebar a[href="/settings"]').count()) === 1);
  check("no page errors (owner)", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}
{
  const booker = { id: "u-booker", name: "Ana Booker", email: "ana@example.com", role: "booker", owner_id: "owner-1" };
  const ctx = await ctxFor(booker, { width: 390, height: 844 });
  const page = await ctx.newPage();
  await page.goto(BASE + "/settings", { waitUntil: "networkidle" });
  check("booker /settings redirects home", new URL(page.url()).pathname === "/dashboard", page.url());
  await page.goto(BASE + "/profile", { waitUntil: "networkidle" });
  check("booker can open profile", (await page.locator("#name").inputValue()) === "Ana Booker");
  check("booker sees team of owner", (await page.locator("main").innerText()).includes("Team of"));
  check("no settings link for booker", (await page.locator('#app-sidebar a[href="/settings"]').count()) === 0);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("mobile profile fits", over <= 0, `overflow=${over}`);
  await page.screenshot({ path: "prof-mobile.png", fullPage: true });
  await ctx.close();
}
{
  const ctx = await browser.newContext();
  const r = await ctx.request.get(BASE + "/api/profile");
  check("api/profile needs sign-in", r.status() === 401, String(r.status()));
  const r2 = await ctx.request.patch(BASE + "/api/profile", { data: { name: "x" } });
  check("api/profile PATCH needs sign-in", r2.status() === 401, String(r2.status()));
  await ctx.close();
}
console.log(results.join("\n"));
await browser.close();
