import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
async function ctxFor(p) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  return ctx;
}
const booker = { id: "u-booker", name: "Ana Booker", email: "ana@example.com", role: "booker", owner_id: "owner-1" };
const otherBooker = { id: "u-off", name: "Off Booker", email: "off@example.com", role: "booker", owner_id: "owner-2" };
const owner = { id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner", owner_id: null };

const otherOwner = { id: "owner-2", name: "Carla Owner", email: "carla@example.com", role: "owner", owner_id: null };

// Owner adds a unit through the form.
const ctx = await ctxFor(owner);
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
await page.goto(BASE + "/dashboard/properties", { waitUntil: "networkidle" });
const before = await page.locator("text=registered").innerText();
await page.getByRole("button", { name: /Add unit/i }).first().click();
const inputs = page.locator("form input");
await inputs.nth(0).fill("Owner Test Villa");
await inputs.nth(1).fill("12 Palm St, Cebu");
const postResp = page.waitForResponse((r) => r.url().includes("/api/properties") && r.request().method() === "POST");
await page.locator("button[type=submit][form=unit-form]").click();
const pr = await postResp;
const created = await pr.json();
check("owner can add a unit", pr.status() === 201, `${pr.status()} ${JSON.stringify(created).slice(0, 160)}`);
check("saved under the owner", created.property?.owner_id === "owner-1", created.property?.owner_id);
check("id and iCal token filled in", !!created.property?.id && !!created.property?.ourIcalToken);
await page.waitForTimeout(800);
check("new unit appears in the list", await page.locator("main li").getByText("Owner Test Villa").count() > 0, `${before} → ${await page.locator("text=registered").innerText()}`);
check("form closed after save", await page.locator("form").count() === 0);
const bad = await ctx.request.post(BASE + "/api/properties", { data: { name: "", address: "x" } });
check("empty name rejected", bad.status() === 400, String(bad.status()));
const id = created.property?.id;

// Booker: sees units and can edit, but can't add or delete.
const bc = await ctxFor(booker);
const bp = await bc.newPage();
bp.on("pageerror", (e) => errors.push(e.message));
await bp.goto(BASE + "/dashboard/properties", { waitUntil: "networkidle" });
check("booker sees the owner's unit", await bp.locator("main li").getByText("Owner Test Villa").count() > 0);
check("booker has no Add unit button", await bp.getByRole("button", { name: /Add unit/i }).count() === 0);
check("booker has no Delete button", await bp.getByRole("button", { name: /^Delete / }).count() === 0);
check("booker still has Edit buttons", await bp.getByRole("button", { name: "Edit Owner Test Villa" }).count() === 1);
await bp.screenshot({ path: "props-booker.png" });
const bpost = await bc.request.post(BASE + "/api/properties", { data: { name: "Sneaky", address: "x" } });
check("booker add refused by the server", bpost.status() === 403 && /owner/i.test((await bpost.json()).error), String(bpost.status()));
const bdel = await bc.request.delete(BASE + "/api/properties?id=" + id);
check("booker delete refused by the server", bdel.status() === 403, String(bdel.status()));
const ed = await bc.request.patch(BASE + "/api/properties", { data: { id, name: "Owner Test Villa 2", address: "12 Palm St, Cebu" } });
check("booker can edit it", ed.status() === 200, String(ed.status()));
await bc.close();

// Another account's owner cannot touch it.
const other = await ctxFor(otherOwner);
const oe = await other.request.patch(BASE + "/api/properties", { data: { id, name: "hijack", address: "x" } });
check("other account can't edit it", oe.status() === 404, String(oe.status()));
const od = await other.request.delete(BASE + "/api/properties?id=" + id);
check("other account can't delete it", od.status() === 404, String(od.status()));
const forged = await other.request.post(BASE + "/api/properties", { data: { name: "Forged", address: "x", owner_id: "owner-1" } });
check("owner_id in body is ignored", (await forged.json()).property?.owner_id === "owner-2");
await other.close();

// Owner deletes it.
const delResp = page.waitForResponse((r) => r.url().includes("/api/properties") && r.request().method() === "DELETE");
await page.reload({ waitUntil: "networkidle" });
check("owner sees the booker's edit", await page.getByText("Owner Test Villa 2").count() > 0);
await page.getByRole("button", { name: "Delete Owner Test Villa 2" }).click();
const dlg = page.getByRole("dialog");
check("delete asks in-app, naming the unit", await dlg.getByText("Delete Owner Test Villa 2?").count() > 0);
await dlg.getByRole("button", { name: "Delete Owner Test Villa 2" }).click();
const dr = await delResp;
check("delete works", dr.status() === 200, String(dr.status()));
await page.waitForTimeout(800);
check("gone from list", await page.locator("main li").getByText("Owner Test Villa 2").count() === 0);
check("delete confirmed by a toast", await page.getByRole("status").getByText("Deleted Owner Test Villa 2").count() > 0);
const anon = await browser.newContext();
const an = await anon.request.post(BASE + "/api/properties", { data: { name: "x", address: "y" } });
check("signed-out request refused", an.status() === 401, String(an.status()));
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
