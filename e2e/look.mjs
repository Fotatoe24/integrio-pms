// UX item 4: restyled pages use the shared dialog, labelled fields, tokens (dark mode) and fit a phone.
import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const users = {
  owner: { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" },
  aud: { id: "u-aud", name: "Ben", email: "b@x.com", role: "auditor", owner_id: "owner-1" },
};
async function ctxFor(who, opts = {}) {
  const u = users[who];
  const ctx = await b.newContext({ viewport: opts.phone ? { width: 375, height: 760 } : { width: 1280, height: 900 }, ...(opts.phone ? { isMobile: true, hasTouch: true } : {}) });
  const t = await new SignJWT(u).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: t, url: BASE }]);
  await ctx.addInitScript(([u, dark]) => {
    localStorage.setItem("integrio_user", JSON.stringify(u));
    if (dark) localStorage.setItem("integrio_theme", "dark");
  }, [u, !!opts.dark]);
  return ctx;
}
const errors = [];
async function open(ctx, path) {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${path}: ${e.message}`));
  await p.goto(BASE + path, { waitUntil: "networkidle" });
  await p.waitForTimeout(300);
  return p;
}
/** Opens a dialog with the button, checks it's labelled and focused, then closes it with Escape. */
async function dialogBasics(p, name, opener, title, fieldLabels) {
  const btn = p.getByRole("button", { name: opener }).first();
  await btn.click();
  const dlg = p.getByRole("dialog", { name: title });
  const shown = (await dlg.count()) === 1;
  check(`${name}: opens the shared dialog "${title}"`, shown);
  if (!shown) return;
  check(`${name}: focus moves into the dialog`, await p.evaluate(() => !!document.activeElement?.closest("[role=dialog]")));
  const missing = [];
  for (const l of fieldLabels) if ((await dlg.getByLabel(l, { exact: false }).count()) === 0) missing.push(l);
  check(`${name}: fields are labelled`, missing.length === 0, missing.join(", "));
  await p.keyboard.press("Escape");
  await p.waitForTimeout(150);
  check(`${name}: Escape closes it`, (await p.getByRole("dialog").count()) === 0);
  check(`${name}: focus returns to the opener`, await btn.evaluate((el) => el === document.activeElement));
}

const owner = await ctxFor("owner");

/* Financials */
{
  const p = await open(owner, "/dashboard/financials");
  const main = await p.locator("main").innerText();
  check("financials: header + stats", /Financials/.test(main) && /Total income/i.test(main) && /Overdue/i.test(main), main.slice(0, 120));
  const chips = p.getByRole("group", { name: "Filter payments by status" });
  await chips.getByRole("button", { name: /^Paid/ }).click();
  check("financials: status chip pressed", (await chips.getByRole("button", { name: /^Paid/ }).getAttribute("aria-pressed")) === "true");
  const pills = await p.locator("main li").allInnerTexts();
  check("financials: Paid filter shows only paid", pills.length > 0 && pills.every((t) => /\bPaid\b/.test(t)), pills.length + "");
  await chips.getByRole("button", { name: /^All/ }).click();
  await dialogBasics(p, "financials", /Add payment/, "Add payment", ["Booking", "Type", "Amount", "Status", "Date paid", "Notes"]);
  await p.getByRole("button", { name: /Add payment/ }).first().click();
  const dlg = p.getByRole("dialog");
  await dlg.getByLabel("Amount (₱)").fill("1234");
  await dlg.getByLabel("Status").selectOption("PAID");
  const resp = p.waitForResponse((r) => r.url().includes("/api/payments") && r.request().method() === "POST");
  await dlg.getByRole("button", { name: "Add payment" }).click();
  const r = await resp;
  check("financials: add payment saves", r.status() < 300, String(r.status()));
  await p.waitForTimeout(600);
  check("financials: toast + dialog closed", (await p.getByRole("status").getByText("Payment added").count()) > 0 && (await p.getByRole("dialog").count()) === 0);
  const edit = p.getByRole("button", { name: /^Edit .*payment$/ }).first();
  check("financials: row actions name the guest", (await edit.count()) === 1 && /Edit .+'s payment/.test(await edit.getAttribute("aria-label")));
  await p.close();
}

/* Guests */
{
  const p = await open(owner, "/dashboard/guests");
  const main = await p.locator("main").innerText();
  check("guests: stat cards", /Staying today/i.test(main) && /Next 7 days/i.test(main) && /Unique guests/i.test(main));
  const nums = await p.evaluate(() => [...document.querySelectorAll("main section p.text-2xl")].map((e) => Number(e.textContent)));
  check("guests: someone staying today; today ≤ 7 days ≤ 30 days", nums.length >= 3 && nums[0] > 0 && nums[0] <= nums[1] && nums[1] <= nums[2], JSON.stringify(nums));
  check("guests: table with row headers", (await p.locator("table th[scope=row]").count()) > 0);
  await p.getByLabel("Search guests").fill("zzzz-nobody");
  await p.waitForTimeout(200);
  check("guests: no-match empty state", /No guests match/.test(await p.locator("main").innerText()));
  await p.close();
}

/* Reports */
{
  const p = await open(owner, "/dashboard/reports");
  const main = await p.locator("main").innerText();
  check("reports: header + 6-month totals", /Reports/.test(main) && /Room revenue/i.test(main) && /Bookings per month/.test(main));
  check("reports: three charts", (await p.locator(".recharts-wrapper").count()) === 3, String(await p.locator(".recharts-wrapper").count()));
  await p.close();
}

/* Units */
{
  const p = await open(owner, "/dashboard/properties");
  await dialogBasics(p, "units", /Add unit/, "Add unit", ["Unit name", "Address", "Description"]);
  const editBtn = p.locator("main li").first().getByRole("button", { name: /^Edit / });
  const unit = (await editBtn.getAttribute("aria-label")).replace(/^Edit /, "");
  await editBtn.click();
  check("units: edit dialog names the unit", (await p.getByRole("dialog", { name: `Edit ${unit}` }).count()) === 1, unit);
  check("units: edit pre-fills the name", (await p.getByRole("dialog").getByLabel("Unit name").inputValue()) === unit);
  await p.keyboard.press("Escape");
  await p.close();
}

/* Owner: bills + employees */
{
  const p = await open(owner, "/owner/bills");
  await p.getByRole("button", { name: /Add bill/ }).first().waitFor({ timeout: 10000 }).catch(() => {});
  await dialogBasics(p, "bills", /Add bill/, /^Add bill · /, ["Unit", "Bill type", "Amount due", "Custom label", "Due day", "Account number", "Note"]);
  await p.close();

  const e = await open(owner, "/owner/employees");
  await e.getByRole("button", { name: /Invite employee/ }).waitFor({ timeout: 10000 }).catch(() => {});
  await dialogBasics(e, "invite", /Invite employee/, "Invite an employee", ["Full name", "Email address", "Role"]);
  await e.getByRole("button", { name: /Invite employee/ }).click();
  const dlg = e.getByRole("dialog");
  await dlg.getByLabel("Full name").fill("Look Tester");
  await dlg.getByLabel("Email address").fill("look.tester@example.com");
  const resp = e.waitForResponse((r) => r.url().includes("/api/") && r.request().method() === "POST");
  await dlg.getByRole("button", { name: "Send invite" }).click();
  const r = await resp;
  await e.waitForTimeout(500);
  const t = await dlg.innerText().catch(() => "");
  check("invite: sends and says so in the dialog", r.status() < 300 && /look\.tester@example\.com|sent/i.test(t), `${r.status()} ${t.slice(0, 120)}`);
  await e.close();
}

/* Auditor */
{
  const ac = await ctxFor("aud");
  const p = await open(ac, "/auditor");
  await p.getByRole("button", { name: /Add expense/ }).waitFor({ timeout: 10000 }).catch(() => {});
  await dialogBasics(p, "auditor", /Add expense/, "Add expense", ["Description", "Category", "Amount"]);
  await p.getByRole("button", { name: /Add expense/ }).click();
  const save = p.getByRole("dialog").getByRole("button", { name: "Save expense" });
  check("auditor: Save waits for a description", await save.isDisabled());
  await p.getByRole("dialog").getByLabel("Description").fill("Look test bulbs");
  check("auditor: Save enabled once filled", !(await save.isDisabled()));
  await p.keyboard.press("Escape");
  await ac.close();
}

/* Dark mode: status tones follow the theme */
{
  const dc = await ctxFor("owner", { dark: true });
  const p = await open(dc, "/dashboard/financials");
  const lum = await p.evaluate(() => {
    const px = (c) => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const out = [];
    for (const el of document.querySelectorAll("main li span.rounded-full")) {
      const [r, g, b, a] = px(getComputedStyle(el).backgroundColor);
      const card = el.closest("section");
      const [R, G, B] = px(getComputedStyle(card).backgroundColor);
      const mix = (x, y) => x * a + y * (1 - a);
      out.push((0.2126 * mix(r, R) + 0.7152 * mix(g, G) + 0.0722 * mix(b, B)) / 255);
    }
    return out.length ? Math.max(...out) : null;
  });
  check("dark: html has .dark", await p.evaluate(() => document.documentElement.classList.contains("dark")));
  check("dark: badge fills stay dark (no pastel boxes)", lum !== null && lum < 0.4, String(lum));
  const ok = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ok-bg").trim());
  check("dark: --ok-bg token resolves", ok.length > 0, ok);
  await p.close();
  await dc.close();
}

/* Phone */
{
  const ph = await ctxFor("owner", { phone: true });
  for (const path of ["/dashboard/financials", "/dashboard/guests", "/dashboard/reports", "/dashboard/properties", "/owner/bills", "/owner/employees"]) {
    const p = await open(ph, path);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`phone ${path}: no sideways scroll`, over <= 1, `${over}px`);
    await p.close();
  }
  const p = await open(ph, "/dashboard/guests");
  check("phone guests: cards instead of the table", (await p.locator("main ul li").first().isVisible()) && !(await p.locator("table").isVisible()));
  await p.close();
  const f = await open(ph, "/dashboard/financials");
  await f.getByRole("button", { name: /Add payment/ }).first().click();
  const box = await f.getByRole("dialog").boundingBox();
  check("phone: dialog fits the screen", box && box.width <= 375 && box.y >= 0 && box.y + box.height <= 760 + 1, JSON.stringify(box));
  const cols = await f.getByRole("dialog").evaluate((d) => {
    const a = d.querySelector("select:nth-of-type(1)");
    const inputs = [...d.querySelectorAll("input,select")].map((e) => Math.round(e.getBoundingClientRect().left));
    return new Set(inputs).size;
  });
  check("phone: one field per row in the dialog", cols === 1, String(cols));
  await f.close();
  await ph.close();
}

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
for (const r of results) console.log(r);
await b.close();
