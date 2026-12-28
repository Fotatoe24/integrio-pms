import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const U = {
  admin: { id: "admin-1", name: "Platform Admin", email: "ad@x.com", role: "SUPER_ADMIN", owner_id: null },
  owner: { id: "owner-1", name: "Louis Owner", email: "o@x.com", role: "owner", owner_id: null },
  owner2: { id: "owner-2", name: "Carla Owner", email: "c@x.com", role: "owner", owner_id: null },
  booker: { id: "u-booker", name: "Ana Booker", email: "a@x.com", role: "booker", owner_id: "owner-1" },
  hk: { id: "u-hk", name: "Rosa", email: "r@x.com", role: "housekeeping", owner_id: "owner-1" },
  aud: { id: "u-aud", name: "Ben", email: "b@x.com", role: "auditor", owner_id: "owner-1" },
};
async function ctxFor(p, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const token = await new SignJWT({ id: p.id, email: p.email, name: p.name, role: p.role })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
  await ctx.addCookies([{ name: "auth-token", value: token, url: BASE }]);
  await ctx.addInitScript((u) => localStorage.setItem("integrio_user", JSON.stringify(u)), p);
  return ctx;
}
const C = {};
for (const k of Object.keys(U)) C[k] = await ctxFor(U[k]);
async function api(who, method, url, data) {
  const r = await C[who].request.fetch(BASE + url, { method, data, failOnStatusCode: false, maxRedirects: 0 });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status(), json };
}
const navLabels = async (page) => page.locator("#app-sidebar nav a").allInnerTexts().then((a) => a.map((s) => s.trim()));
const U2 = { ...U, hk: U.hk };
const peso = (n) => "₱" + Number(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const thisMonth = (rows, src, today) => rows.filter((r) => r.source === src && r.date.slice(0, 7) === today.slice(0, 7)).reduce((t, r) => t + r.amount, 0);

/* setup */
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_pos", value: true });
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_banquet", value: true });
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_pos", value: true });
for (const k of Object.keys(C)) await C[k].close();
for (const k of Object.keys(U)) C[k] = await ctxFor(U[k]);
const adobo = (await api("owner", "POST", "/api/pos/menu", { name: "Chicken Adobo", category: "Mains", price: 180 })).json.item;
const rice = (await api("owner", "POST", "/api/pos/menu", { name: "Garlic Rice", category: "Sides", price: 45 })).json.item;
await api("owner", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 1 }], pay: { method: "GCASH", receiverId: "r1" } });
let r = await api("booker", "POST", "/api/pos", { items: [{ menuItemId: rice.id, qty: 2 }], bookingId: "b1" });
check("room charge saved as open tab on the stay", r.json?.order?.status === "OPEN" && r.json.order.bookingId === "b1");
await api("booker", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 1 }], bookingId: "b1" });
await api("booker", "POST", "/api/pos", { items: [{ menuItemId: rice.id, qty: 1 }], tableLabel: "3" });
const hall = (await api("owner", "POST", "/api/banquets/venues", { name: "Garden Pavilion", capacity: 80, baseRate: 25000 })).json.venue;
const today = (await api("owner", "GET", "/api/pos")).json.today;
const [Y, M, D] = today.split("-").map(Number);
const evDate = new Date(Date.UTC(Y, M - 1, D + 3)).toISOString().slice(0, 10);
const ev = (await api("owner", "POST", "/api/banquets", { venueId: hall.id, clientName: "Reyes Debut", eventType: "Debut", eventDate: evDate, startTime: "17:00", endTime: "22:00", pax: 60, status: "CONFIRMED" })).json.event;
await api("owner", "POST", "/api/banquets", { venueId: hall.id, clientName: "Santos Inquiry", eventDate: evDate, startTime: "08:00", endTime: "11:00", status: "INQUIRY" });
await api("owner", "POST", "/api/banquets/payments", { eventId: ev.id, kind: "DEPOSIT", amount: 10000, method: "GCASH", receiverId: "r1" });
await api("owner", "POST", "/api/banquets/payments", { eventId: ev.id, kind: "REFUND", amount: 1000, method: "CASH", receiverId: "r2" });

/* API */
r = await api("booker", "GET", "/api/dashboard/bookings");
check("bookings: room charges for the stay (2 × ₱45 + ₱180 = ₱270)", r.json.roomCharges?.b1?.count === 2 && r.json.roomCharges.b1.amount === 270, JSON.stringify(r.json.roomCharges));
check("bookings: unlinked open tab isn't a room charge", Object.keys(r.json.roomCharges).length === 1);
const fin = (await api("owner", "GET", "/api/dashboard/financials")).json.income;
check("financials: pos and banquet sources shown", fin.pos === true && fin.banquet === true);
check("financials: restaurant this month ₱180 (open tabs not counted)", thisMonth(fin.rows, "pos", fin.today) === 180, thisMonth(fin.rows, "pos", fin.today));
check("financials: banquets net ₱9,000 (refund subtracted)", thisMonth(fin.rows, "banquet", fin.today) === 9000);
const roomsPaid = (await api("owner", "GET", "/api/dashboard/financials")).json.payments.filter((p) => p.status === "PAID" && p.paidAt).reduce((t, p) => t + Number(p.amount) * (p.type === "REFUND" ? -1 : 1), 0);
check("financials: rooms income matches paid room payments", thisMonth(fin.rows, "rooms", fin.today) === roomsPaid, `${thisMonth(fin.rows, "rooms", fin.today)} vs ${roomsPaid}`);
const col = (await api("owner", "GET", "/api/dashboard/collections")).json;
const byName = (n, src) => col.income.rows.filter((x) => x.receiver === n && x.source === src).reduce((t, x) => t + x.amount, 0);
check("collections: Ana got ₱180 POS + ₱10,000 banquet", byName("Ana", "pos") === 180 && byName("Ana", "banquet") === 10000);
check("collections: Louis's refund counts −₱1,000", byName("Louis", "banquet") === -1000);
check("collections lists receivers", col.receivers.map((x) => x.name).join() === "Ana,Louis");
for (const [who, q] of [["booker", "collections"], ["booker", "financials"], ["hk", "collections"]]) {
  const x = await api(who, "GET", `/api/dashboard/${q}`);
  check(`${who} can't read ${q}`, x.status === 403, String(x.status));
}
r = await api("owner", "GET", "/api/dashboard/calendar");
check("calendar: owner gets venue and both live events", r.json.banquets?.venues.length === 1 && r.json.banquets.events.length === 2, JSON.stringify(r.json.banquets)?.slice(0, 200));
check("calendar: events carry no money", !/total_fee|amount|paid/.test(JSON.stringify(r.json.banquets)));
r = await api("booker", "GET", "/api/dashboard/calendar");
check("calendar: booker sees events", r.json.banquets?.events.length === 2);
r = await api("hk", "GET", "/api/dashboard/calendar");
check("calendar: housekeeping gets no banquet data", r.status === 200 && r.json.banquets === null, `${r.status} ${JSON.stringify(r.json.banquets)}`);
r = await api("owner2", "GET", "/api/dashboard/bookings");
check("owner-2 sees no room charges", JSON.stringify(r.json.roomCharges) === "{}");
r = await api("owner2", "PATCH", "/api/pos", { action: "settle_room", bookingId: "b1", method: "CASH" });
check("owner-2 can't settle owner-1's room charges", r.status === 400 && /no open/.test(r.json?.error), `${r.status} ${r.json?.error}`);
r = await api("booker", "PATCH", "/api/pos", { action: "settle_room", bookingId: "b1", method: "BITCOIN" });
check("settle needs a valid method", r.status === 400);
r = await api("booker", "PATCH", "/api/pos", { action: "settle_room", bookingId: "b1", method: "CASH", receiverId: "nope" });
check("settle needs a known receiver", r.status === 400);
r = await api("hk", "PATCH", "/api/pos", { action: "settle_room", bookingId: "b1", method: "CASH" });
check("housekeeping can't settle", r.status === 403);

/* UI: bookings */
{
  const p = await C.booker.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/dashboard/bookings", { waitUntil: "networkidle" });
  const card = p.locator("div").filter({ has: p.getByText("John Reyes", { exact: true }) }).filter({ has: p.getByText("Restaurant charges") }).last();
  check("booking card shows restaurant charges ₱270.00", await card.getByText("₱270.00").isVisible());
  const sels = p.locator("select").filter({ has: p.locator('option[value="CHECKED_OUT"]') });
  let statusSel = null;
  for (let i = 0; i < (await sels.count()); i++) if ((await sels.nth(i).inputValue()) === "CHECKED_IN") { statusSel = sels.nth(i); break; }
  await statusSel.selectOption("CHECKED_OUT");
  const ask = p.getByRole("dialog");
  await ask.waitFor({ timeout: 5000 }).catch(() => {});
  const dialogMsg = await ask.innerText().catch(() => "");
  check("checking out with open charges asks first (in-app)", /₱270\.00 in unpaid restaurant charges/.test(dialogMsg), dialogMsg);
  await ask.getByRole("button", { name: "Cancel" }).click().catch(() => {});
  await p.waitForTimeout(400);
  check("cancelling keeps the guest checked in", (await statusSel.inputValue()) === "CHECKED_IN");
  await card.scrollIntoViewIfNeeded();
  await p.screenshot({ path: "money-booking.png" });
  await card.getByRole("button", { name: "Settle" }).click();
  const dlg = p.getByRole("dialog");
  check("settle dialog lists both orders", (await dlg.locator("li").count()) === 2);
  await dlg.getByRole("radio", { name: "GCash" }).click();
  await dlg.locator("select").selectOption("r2");
  await p.screenshot({ path: "money-settle.png" });
  await dlg.getByRole("button", { name: "Paid ₱270.00" }).click();
  await p.waitForTimeout(1200);
  check("settled: confirmation shown", await p.getByText("2 restaurant orders settled · ₱270.00").isVisible());
  check("no page errors on bookings", errs.length === 0, errs.join(" | "));
  await p.close();
}
r = await api("booker", "PATCH", "/api/pos", { action: "settle_room", bookingId: "b1", method: "CASH" });
check("settling again → nothing open", r.status === 400);
r = await api("owner", "GET", "/api/pos?status=PAID");
check("settled orders are PAID via GCash to Louis", r.json.orders.filter((o) => o.bookingId === "b1").every((o) => o.status === "PAID" && o.payment_method === "GCASH" && o.receiver_id === "r2") && r.json.orders.filter((o) => o.bookingId === "b1").length === 2);

/* UI: POS wording */
{
  const p = await C.booker.newPage();
  await p.goto(BASE + "/pos", { waitUntil: "networkidle" });
  await p.getByRole("button", { name: /^Add Chicken Adobo/ }).click();
  await p.locator("select").filter({ has: p.locator("option", { hasText: "No linked stay" }) }).selectOption("b1");
  check("POS: linked stay turns the button into Charge to room", await p.getByRole("button", { name: "Charge to room" }).isVisible());
  await p.getByRole("button", { name: "Charge to room" }).click();
  await p.waitForTimeout(800);
  const st = await p.getByRole("status").first().innerText();
  check("POS: notice says charged to John Reyes's room", /charged to John Reyes's room/.test(st), st);
  await p.getByRole("tab", { name: "Orders" }).click();
  check("POS: orders list labels it Charged to room", await p.getByText("Charged to room").first().isVisible());
  await p.close();
}

/* UI: financials, reports, receivers */
{
  const p = await C.owner.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/dashboard/financials", { waitUntil: "networkidle" });
  const sec = p.getByRole("region", { name: "Income by source" });
  const txt = await sec.innerText();
  check("financials: restaurant ₱450.00 after settling (180 + 270)", /Restaurant\s*₱450\.00/i.test(txt), txt.replace(/\n/g, " | "));
  check("financials: banquets ₱9,000.00", /Banquets\s*₱9,000\.00/i.test(txt));
  check("financials: all income = rooms + 450 + 9000", new RegExp(`All income\\s*${peso(roomsPaid + 9450).replace(/[.$]/g, "\\$&")}`, "i").test(txt), peso(roomsPaid + 9450));
  await sec.getByRole("tab", { name: "Last month" }).click();
  check("financials: last month has no add-on income", /Restaurant\s*₱0\.00/i.test(await sec.innerText()));
  await sec.getByRole("tab", { name: "This month" }).click();
  await p.screenshot({ path: "money-financials.png", fullPage: false });
  await p.goto(BASE + "/dashboard/reports", { waitUntil: "networkidle" });
  await p.waitForTimeout(800);
  const legend = await p.locator(".recharts-legend-wrapper").allInnerTexts();
  check("reports: revenue stacked by Rooms / Restaurant / Banquets", legend.some((l) => /Rooms/.test(l) && /Restaurant/.test(l) && /Banquets/.test(l)), legend.join("|"));
  await p.screenshot({ path: "money-reports.png", fullPage: true });
  await p.goto(BASE + "/owner/receivers", { waitUntil: "networkidle" });
  await p.waitForTimeout(800);
  const table = p.getByRole("table", { name: "Collections by receiver" });
  const rowsTxt = await table.getByRole("row").allInnerTexts();
  const louis = rowsTxt.find((x) => x.startsWith("Louis")) ?? "";
  check("receivers: Louis row = ₱270.00 restaurant, −₱1,000.00 banquets", /₱270\.00/.test(louis) && /-₱1,000\.00|−₱1,000\.00/.test(louis), louis.replace(/\n/g, " | "));
  const ana = rowsTxt.find((x) => x.startsWith("Ana")) ?? "";
  check("receivers: Ana row has ₱180.00 restaurant and ₱10,000.00 banquets", /₱180\.00/.test(ana) && /₱10,000\.00/.test(ana), ana.replace(/\n/g, " | "));
  await p.screenshot({ path: "money-receivers.png", fullPage: true });
  check("no page errors (owner money pages)", errs.length === 0, errs.join(" | "));

  await p.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
  await p.waitForTimeout(600);
  check("calendar: Venues section with Garden Pavilion", await p.locator(".ec-section").getByText("Venues").isVisible() && await p.locator(".ec-unit .name", { hasText: "Garden Pavilion" }).isVisible());
  const evCards = p.locator("a.ec-event");
  check("calendar: two event cards, inquiry styled differently", (await evCards.count()) === 2 && (await p.locator("a.ec-event.inq").count()) === 1);
  await p.locator("a.ec-event", { hasText: "Reyes Debut" }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: "money-calendar.png" });
  await p.locator("a.ec-event", { hasText: "Reyes Debut" }).click();
  await p.waitForURL(/\/banquets/);
  await p.waitForTimeout(1200);
  check("calendar event opens its banquet details", await p.getByRole("dialog").getByText("Reyes Debut").first().isVisible().catch(() => false));
  check("event link removed from the URL", !p.url().includes("event="), p.url());
  await p.close();
}
{
  const p = await C.hk.newPage();
  await p.goto(BASE + "/dashboard/calendar", { waitUntil: "networkidle" });
  check("housekeeping calendar: no venue rows", (await p.locator(".ec-section").count()) === 0 && (await p.locator("a.ec-event").count()) === 0);
  await p.close();
}
{
  const m = await ctxFor(U.owner, { width: 390, height: 844 });
  const p = await m.newPage();
  for (const path of ["/dashboard/financials", "/owner/receivers", "/dashboard/bookings"]) {
    await p.goto(BASE + path, { waitUntil: "networkidle" });
    await p.waitForTimeout(400);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`mobile ${path}: no sideways scroll`, over <= 0, "overflow=" + over);
    await p.screenshot({ path: `money-mobile${path.replace(/\//g, "_")}.png`, fullPage: true });
  }
  await m.close();
}

/* Feature off: back to rooms only */
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_pos", value: false });
await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_banquet", value: false });
const off = (await api("owner", "GET", "/api/dashboard/financials")).json.income;
check("off: no add-on sources or rows", off.pos === false && off.banquet === false && off.rows.every((x) => x.source === "rooms"));
r = await api("booker", "GET", "/api/dashboard/bookings");
check("off: no room charges", JSON.stringify(r.json.roomCharges) === "{}");
r = await api("owner", "GET", "/api/dashboard/calendar");
check("off: calendar has no banquets", r.json.banquets === null);
{
  const p = await C.owner.newPage();
  await p.goto(BASE + "/dashboard/financials", { waitUntil: "networkidle" });
  const t = await p.getByRole("region", { name: "Income by source" }).innerText();
  check("off: financials shows Rooms only", /Rooms/i.test(t) && !/Restaurant|Banquets/i.test(t), t.replace(/\n/g, " | "));
  await p.goto(BASE + "/dashboard/reports", { waitUntil: "networkidle" });
  await p.waitForTimeout(600);
  check("off: reports keeps the single revenue line", (await p.locator(".recharts-legend-wrapper").count()) === 0 && (await p.locator(".recharts-line").count()) === 1);
  await p.close();
}
console.log(results.join("\n"));
console.log(results.filter((x) => x.startsWith("PASS")).length + " pass, " + results.filter((x) => x.startsWith("FAIL")).length + " fail");
await browser.close();
