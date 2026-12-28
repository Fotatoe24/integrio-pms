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

/* ── 1. Off by default ── */
{
  const p = await C.owner.newPage();
  await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
  const labels = await navLabels(p);
  check("off: owner sidebar has no POS/Menu/Banquets", !labels.some((l) => /Restaurant POS|^Menu$|Banquets/.test(l)), labels.join(","));
  await p.goto(BASE + "/pos", { waitUntil: "networkidle" });
  check("off: /pos shows the notice", await p.getByText("Restaurant POS isn't turned on").isVisible());
  await p.goto(BASE + "/banquets", { waitUntil: "networkidle" });
  check("off: /banquets shows the notice", await p.getByText("Banquets isn't turned on").isVisible());
  await p.screenshot({ path: "addon-off.png" });
  await p.close();
  const a = await api("owner", "GET", "/api/pos");
  check("off: /api/pos 403", a.status === 403 && /Restaurant POS is turned off/.test(a.json?.error), `${a.status} ${a.json?.error}`);
  const b = await api("owner", "GET", "/api/banquets");
  check("off: /api/banquets 403", b.status === 403, String(b.status));
  const s = await api("owner", "GET", "/api/account/settings");
  check("settings returns posEnabled/banquetEnabled false", s.json?.posEnabled === false && s.json?.banquetEnabled === false, JSON.stringify(s.json));
  const own = await api("owner", "PATCH", "/api/account/settings", { posEnabled: true });
  check("owner can't switch POS on via settings", own.status === 400, String(own.status));
  const own2 = await api("owner", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_pos", value: true });
  check("owner can't use the admin toggle", own2.status === 403, String(own2.status));
}

/* ── 2. Admin turns them on ── */
{
  const p = await C.admin.newPage();
  await p.goto(BASE + "/admin/accounts", { waitUntil: "networkidle" });
  const sw = (f) => p.getByRole("switch", { name: `${f} for Louis Owner` });
  check("admin sees four switches", (await sw("iCal sync").count()) + (await sw("Commissions").count()) + (await sw("Restaurant POS").count()) + (await sw("Banquets").count()) === 4);
  await sw("Restaurant POS").click(); await p.waitForTimeout(600);
  await sw("Banquets").click(); await p.waitForTimeout(600);
  check("POS switch on", (await sw("Restaurant POS").getAttribute("aria-checked")) === "true");
  check("Banquets switch on", (await sw("Banquets").getAttribute("aria-checked")) === "true");
  await p.screenshot({ path: "addon-admin.png" });
  await p.setViewportSize({ width: 820, height: 900 });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("admin accounts fits at md width", over <= 0, "overflow=" + over);
  await p.screenshot({ path: "addon-admin-md.png" });
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(BASE + "/admin", { waitUntil: "networkidle" });
  const feed = await p.locator("main").innerText();
  check("activity feed says turned Restaurant POS on", /turned Restaurant POS on for\s*Louis Owner/.test(feed));
  check("activity feed says turned Banquets on", /turned Banquets on for\s*Louis Owner/.test(feed));
  await p.close();
  // owner-2 too, for isolation tests
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_pos", value: true });
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_banquet", value: true });
  const g = await api("admin", "GET", "/api/admin/accounts");
  const o1 = g.json.accounts.find((a) => a.id === "owner-1");
  check("admin API returns flags only (no sales)", o1.pos_enabled === true && o1.banquet_enabled === true && !JSON.stringify(g.json).match(/salesToday|total_fee|PosOrder/));
}

/* ── 3. Who sees what ── */
for (const k of Object.keys(C)) await C[k].close();
for (const k of Object.keys(U)) C[k] = await ctxFor(U[k]);
{
  const p = await C.owner.newPage();
  await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
  let labels = await navLabels(p);
  check("on: owner sees Restaurant POS, Menu, Banquets", ["Restaurant POS", "Menu", "Banquets"].every((l) => labels.includes(l)), labels.join(","));
  await p.close();
  const b = await C.booker.newPage();
  await b.goto(BASE + "/dashboard", { waitUntil: "networkidle" });
  labels = await navLabels(b);
  check("on: booker sees POS and Banquets but not Menu", labels.includes("Restaurant POS") && labels.includes("Banquets") && !labels.includes("Menu"), labels.join(","));
  await b.goto(BASE + "/pos/menu");
  check("booker /pos/menu redirected", !b.url().includes("/pos/menu"), b.url());
  await b.close();
  for (const who of ["hk", "aud"]) {
    const x = await C[who].newPage();
    await x.goto(BASE + "/pos");
    const lab = await navLabels(x);
    check(`${who}: /pos redirected, no add-on links`, !x.url().endsWith("/pos") && !lab.some((l) => /POS|Banquets/.test(l)), x.url());
    await x.close();
    const r = await api(who, "GET", "/api/pos");
    check(`${who}: /api/pos 403`, r.status === 403, String(r.status));
  }
}

/* ── 4. Menu + orders (API) ── */
const mk = async (who, name, price, category = "Mains") => (await api(who, "POST", "/api/pos/menu", { name, category, price })).json?.item;
const adobo = await mk("owner", "Chicken Adobo", 180);
const rice = await mk("owner", "Garlic Rice", 45, "Sides");
const halo = await mk("owner", "Halo-halo", 120, "Desserts");
check("owner adds menu items", adobo?.id && rice?.id && halo?.id);
const bookerMenu = await api("booker", "POST", "/api/pos/menu", { name: "x", price: 1 });
check("booker can't add menu items", bookerMenu.status === 403, String(bookerMenu.status));
await api("owner", "PATCH", "/api/pos/menu", { id: halo.id, isAvailable: false });

let r = await api("booker", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 2, price: 1 }, { menuItemId: rice.id, qty: 2 }], orderType: "DINE_IN", tableLabel: "4", unit_price: 1, total: 1 });
const o1 = r.json?.order;
check("order total from DB prices (2×180 + 2×45 = 450)", r.status === 201 && Number(o1?.total) === 450 && o1.items.length === 2, `${r.status} ${o1?.total} ${r.json?.error ?? ""}`);
check("first order is #1, OPEN, created by booker", o1?.order_no === 1 && o1.status === "OPEN" && o1.created_by_name === "Ana Booker");
r = await api("booker", "POST", "/api/pos", { items: [{ menuItemId: halo.id, qty: 1 }] });
check("sold-out item rejected", r.status === 400 && /sold out/.test(r.json?.error), `${r.status} ${r.json?.error}`);
r = await api("booker", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 0 }] });
check("qty 0 rejected", r.status === 400);
r = await api("booker", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 1.5 }] });
check("fractional qty rejected", r.status === 400);
r = await api("owner", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 1 }], discount: 500, pay: { method: "GCASH", receiverId: "r1" } });
const o2 = r.json?.order;
check("discount clamped to subtotal; charged now = PAID #2", o2?.order_no === 2 && o2.status === "PAID" && Number(o2.discount) === 180 && Number(o2.total) === 0 && o2.paidAt, JSON.stringify({ n: o2?.order_no, s: o2?.status, d: o2?.discount, t: o2?.total }));
r = await api("owner", "POST", "/api/pos", { items: [{ menuItemId: rice.id, qty: 3 }], pay: { method: "CASH" } });
const o3 = r.json?.order;
r = await api("owner", "POST", "/api/pos", { items: [{ menuItemId: rice.id, qty: 1 }], pay: { method: "CASH", receiverId: "not-mine" } });
check("unknown receiver rejected", r.status === 400, String(r.status));
r = await api("booker", "POST", "/api/pos", { items: [{ menuItemId: rice.id, qty: 1 }], bookingId: "b1" });
check("linking a stay fills guest and unit", r.status === 201 && r.json.order.customer_name === "John Reyes" && r.json.order.table_label === "Garden Studio", `${r.status} ${r.json?.order?.customer_name}/${r.json?.order?.table_label} ${r.json?.error ?? ""}`);
const o4 = r.json?.order;

r = await api("booker", "PATCH", "/api/pos", { id: o1.id, action: "add_items", items: [{ menuItemId: adobo.id, qty: 1 }] });
check("add items recomputes total (450 + 180 = 630)", Number(r.json?.order?.total) === 630 && r.json.order.items.length === 3, `${r.json?.order?.total}`);
r = await api("booker", "PATCH", "/api/pos", { id: o3.id, action: "add_items", items: [{ menuItemId: adobo.id, qty: 1 }] });
check("can't add items to a paid order", r.status === 400);
r = await api("booker", "PATCH", "/api/pos", { id: o3.id, action: "void", reason: "oops" });
check("booker can't void a paid order", r.status === 403, String(r.status));
r = await api("booker", "PATCH", "/api/pos", { id: o4.id, action: "void" });
check("void needs a reason", r.status === 400);
r = await api("booker", "PATCH", "/api/pos", { id: o4.id, action: "void", reason: "Guest changed mind" });
check("booker voids an open order", r.json?.order?.status === "VOID", r.json?.error);
r = await api("owner", "PATCH", "/api/pos", { id: o1.id, action: "pay", method: "MAYA", receiverId: "r2" });
check("mark open order paid", r.json?.order?.status === "PAID" && r.json.order.payment_method === "MAYA");
r = await api("owner", "PATCH", "/api/pos", { id: o3.id, action: "void", reason: "Refunded" });
check("owner can void a paid order", r.json?.order?.status === "VOID");
r = await api("owner", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 1 }] }); // open tab ₱180
const g = await api("booker", "GET", "/api/pos");
const st = g.json?.stats;
// paid today: o1 630 + o2 0 (o3 voided) = 630; orders today non-void: o1,o2,o5 = 3; open: o5 180; top: Chicken Adobo qty 2+1+1+1 = 5 (o3 voided excluded)
check("stats: sales today 630", st?.salesToday === 630, JSON.stringify(st));
check("stats: orders today 3 (voids excluded)", st?.ordersToday === 3);
check("stats: open tabs 1 / 180", st?.openTabs.count === 1 && st.openTabs.amount === 180);
check("stats: top seller Chicken Adobo × 5", st?.topSeller?.name === "Chicken Adobo" && st.topSeller.qty === 5, JSON.stringify(st?.topSeller));
check("GET lists today's orders with items", g.json.orders.length === 5 && g.json.orders.every((o) => Array.isArray(o.items)));
check("in-house stays listed", g.json.inHouse.some((s) => s.guestName === "John Reyes"), JSON.stringify(g.json.inHouse.map((s) => s.guestName)));
const gf = await api("booker", "GET", "/api/pos?status=VOID");
check("status filter", gf.json.orders.length === 2 && gf.json.orders.every((o) => o.status === "VOID"));

/* ── 5. Isolation (owner-2 against owner-1's data) ── */
const iso = [
  ["PATCH", "/api/pos/menu", { id: adobo.id, price: 1 }],
  ["DELETE", `/api/pos/menu?id=${adobo.id}`],
  ["PATCH", "/api/pos", { id: o1.id, action: "void", reason: "x" }],
  ["PATCH", "/api/pos", { id: "not-a-uuid", action: "pay", method: "CASH" }],
];
for (const [m, u, d] of iso) {
  const x = await api("owner2", m, u, d);
  check(`owner-2 ${m} ${u.split("?")[0]} on owner-1 data → 404`, x.status === 404, `${x.status} ${x.json?.error}`);
}
r = await api("owner2", "POST", "/api/pos", { items: [{ menuItemId: adobo.id, qty: 1 }] });
check("owner-2 can't order owner-1's menu items", r.status === 400, String(r.status));
r = await api("owner2", "GET", "/api/pos");
check("owner-2 sees none of owner-1's orders or menu", r.json.orders.length === 0 && r.json.menu.length === 0 && r.json.stats.salesToday === 0);
r = await api("owner2", "POST", "/api/pos/menu", { name: "Pancit", price: 150 });
const pancit = r.json?.item;
r = await api("owner2", "POST", "/api/pos", { items: [{ menuItemId: pancit.id, qty: 1 }], bookingId: "b1" });
check("owner-2 can't link owner-1's stay", r.status === 400, `${r.status} ${r.json?.error}`);
r = await api("owner2", "POST", "/api/pos", { items: [{ menuItemId: pancit.id, qty: 1 }] });
check("owner-2's order numbering starts at #1", r.json?.order?.order_no === 1, String(r.json?.order?.order_no));

/* ── 6. Banquets (API) ── */
r = await api("owner", "POST", "/api/banquets/venues", { name: "Garden Pavilion", capacity: 80, baseRate: 25000 });
const hall = r.json?.venue;
check("owner adds a venue", r.status === 201 && hall?.is_active === true);
r = await api("booker", "POST", "/api/banquets/venues", { name: "x" });
check("booker can't add venues (proxy)", r.status === 403, String(r.status));
const today = g.json.today;
const [Y, M, D] = today.split("-").map(Number);
const future = new Date(Date.UTC(Y, M - 1, D + 10)).toISOString().slice(0, 10);
r = await api("booker", "POST", "/api/banquets", { venueId: hall.id, clientName: "Reyes Debut", eventType: "Debut", eventDate: future, startTime: "17:00", endTime: "22:00", pax: 100, status: "CONFIRMED" });
const ev1 = r.json?.event;
check("event fee prefilled from base rate", Number(ev1?.total_fee) === 25000, `${r.status} ${ev1?.total_fee} ${r.json?.error ?? ""}`);
check("over-capacity pax warns, still saves", r.status === 201 && /capacity/.test(r.json?.warning ?? ""), r.json?.warning);
r = await api("booker", "POST", "/api/banquets", { venueId: hall.id, clientName: "Cruz Wedding", eventDate: future, startTime: "20:00", endTime: "23:00", totalFee: 30000, status: "CONFIRMED" });
check("overlapping confirmed event → 409 naming the clash", r.status === 409 && /Reyes Debut/.test(r.json?.error) && /17:00/.test(r.json?.error), `${r.status} ${r.json?.error}`);
r = await api("booker", "POST", "/api/banquets", { venueId: hall.id, clientName: "Cruz Wedding", eventDate: future, startTime: "20:00", endTime: "23:00", totalFee: 30000, status: "INQUIRY" });
const ev2 = r.json?.event;
check("overlapping inquiry saves with a warning", r.status === 201 && /Reyes Debut/.test(r.json?.warning ?? ""), `${r.status} ${r.json?.warning}`);
r = await api("booker", "PATCH", "/api/banquets", { id: ev2.id, status: "CONFIRMED" });
check("confirming the overlapping inquiry → 409", r.status === 409, String(r.status));
r = await api("booker", "POST", "/api/banquets", { venueId: hall.id, clientName: "Back to back", eventDate: future, startTime: "22:00", endTime: "23:30", status: "CONFIRMED" });
check("touching times (22:00 after 22:00 end) don't clash", r.status === 201, `${r.status} ${r.json?.error}`);
r = await api("booker", "POST", "/api/banquets", { venueId: hall.id, clientName: "Bad", eventDate: future, startTime: "18:00", endTime: "17:00" });
check("end before start rejected", r.status === 400);
r = await api("booker", "POST", "/api/banquets/payments", { eventId: ev1.id, kind: "DEPOSIT", amount: 10000, method: "GCASH", receiverId: "r1" });
r = await api("booker", "POST", "/api/banquets/payments", { eventId: ev1.id, kind: "PAYMENT", amount: 5000, method: "CASH" });
r = await api("booker", "POST", "/api/banquets/payments", { eventId: ev1.id, kind: "REFUND", amount: 1000, method: "CASH" });
const refundId = r.json?.payment?.id;
r = await api("booker", "POST", "/api/banquets/payments", { eventId: ev1.id, kind: "PAYMENT", amount: 0 });
check("zero payment rejected", r.status === 400);
let bg = await api("booker", "GET", "/api/banquets");
let e1 = bg.json.events.find((e) => e.id === ev1.id);
check("paid = 10000 + 5000 − 1000 = 14000; balance 11000", e1.paid === 14000 && e1.balance === 11000, `${e1.paid} / ${e1.balance}`);
check("upcoming sorted ascending", bg.json.events.every((e, i, a) => i === 0 || a[i - 1].event_date + a[i - 1].start_time <= e.event_date + e.start_time));
const bs = bg.json.stats;
check("stats: upcoming confirmed 2", bs.upcomingConfirmed === 2, JSON.stringify(bs));
check("stats: balances due = 11000 + 25000 (back-to-back at base rate)", bs.balancesDue.amount === 36000 && bs.balancesDue.count === 2, JSON.stringify(bs.balancesDue));
r = await api("booker", "DELETE", `/api/banquets/payments?id=${refundId}`);
check("booker can't delete a payment", r.status === 403);
r = await api("booker", "DELETE", `/api/banquets?id=${ev2.id}`);
check("booker can't delete an event", r.status === 403);
r = await api("owner2", "POST", "/api/banquets/payments", { eventId: ev1.id, kind: "PAYMENT", amount: 1 });
check("owner-2 can't pay into owner-1's event", r.status === 404, String(r.status));
r = await api("owner2", "PATCH", "/api/banquets", { id: ev1.id, clientName: "Hijack" });
check("owner-2 can't edit owner-1's event", r.status === 404, String(r.status));
r = await api("owner2", "PATCH", "/api/banquets/venues", { id: hall.id, name: "Hijack" });
check("owner-2 can't edit owner-1's venue", r.status === 404, String(r.status));
r = await api("owner2", "POST", "/api/banquets", { venueId: hall.id, clientName: "x", eventDate: future, startTime: "08:00", endTime: "09:00" });
check("owner-2 can't book owner-1's venue", r.status === 400, String(r.status));
r = await api("owner2", "DELETE", `/api/banquets/payments?id=${refundId}`);
check("owner-2 can't delete owner-1's payment", r.status === 404, String(r.status));
r = await api("owner2", "GET", "/api/banquets?scope=all");
check("owner-2 sees none of owner-1's venues or events", r.json.venues.length === 0 && r.json.events.length === 0);
r = await api("owner", "DELETE", `/api/banquets/venues?id=${hall.id}`);
check("venue with events can't be deleted", r.status === 409 && /Deactivate/.test(r.json?.error), `${r.status}`);
r = await api("owner", "PATCH", "/api/banquets/venues", { id: hall.id, isActive: false });
r = await api("booker", "POST", "/api/banquets", { venueId: hall.id, clientName: "x", eventDate: future, startTime: "08:00", endTime: "09:00" });
check("inactive venue can't take new events", r.status === 400 && /inactive/.test(r.json?.error));
r = await api("booker", "PATCH", "/api/banquets", { id: ev1.id, notes: "Bring cake" });
check("existing event at a now-inactive venue still editable", r.status === 200, `${r.status} ${r.json?.error}`);
await api("owner", "PATCH", "/api/banquets/venues", { id: hall.id, isActive: true });
r = await api("owner", "DELETE", `/api/banquets/payments?id=${refundId}`);
check("owner deletes a payment", r.status === 200);
r = await api("owner", "DELETE", `/api/banquets?id=${ev2.id}`);
check("owner deletes an event", r.status === 200);

/* ── 7. UI ── */
{
  const p = await C.owner.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/pos/menu", { waitUntil: "networkidle" });
  check("menu page lists categories", await p.getByRole("heading", { name: /Mains/ }).isVisible());
  await p.getByRole("button", { name: "Add item" }).click();
  await p.getByRole("dialog").getByRole("textbox").first().fill("Sinigang");
  await p.getByRole("dialog").locator('input[list="menu-categories"]').fill("Soups");
  await p.getByRole("dialog").locator('input[type="number"]').fill("220");
  await p.getByRole("dialog").getByRole("button", { name: "Add item" }).click();
  await p.waitForTimeout(500);
  check("menu UI: add item", await p.getByText("Sinigang").isVisible() && await p.getByRole("heading", { name: /Soups/ }).isVisible());
  await p.getByRole("button", { name: /Sinigang: available/ }).click();
  await p.waitForTimeout(400);
  check("menu UI: mark sold out", await p.getByRole("button", { name: /Sinigang: sold out/ }).isVisible());
  await p.screenshot({ path: "addon-menu.png", fullPage: true });

  await p.goto(BASE + "/pos", { waitUntil: "networkidle" });
  check("POS UI: sold-out items hidden from the grid", await p.getByRole("button", { name: /^Add Sinigang/ }).count() === 0);
  await p.getByRole("button", { name: /^Add Chicken Adobo/ }).click();
  await p.getByRole("button", { name: /^Add Chicken Adobo/ }).click();
  await p.getByRole("button", { name: /^Add Garlic Rice/ }).click();
  check("POS UI: cart total 405", /₱405\.00/.test(await p.locator("dl").last().innerText()));
  await p.screenshot({ path: "addon-pos.png", fullPage: true });
  await p.getByRole("button", { name: /^Charge/ }).click();
  await p.getByRole("radio", { name: "GCash" }).click();
  await p.getByRole("dialog").locator("select").selectOption("r1");
  await p.getByRole("button", { name: /^Paid ₱405/ }).click();
  await p.waitForTimeout(800);
  check("POS UI: charge shows order number", /Order #\d+ paid/.test(await p.getByRole("status").first().innerText()), await p.getByRole("status").first().innerText());
  await p.getByRole("tab", { name: "Orders" }).click();
  await p.waitForTimeout(300);
  check("POS UI: orders tab shows it as paid via GCash · Ana", await p.getByText("GCash · Ana").first().isVisible());
  await p.screenshot({ path: "addon-orders.png", fullPage: true });
  check("no page errors (owner)", errs.length === 0, errs.join(" | "));
  await p.close();

  const b = await C.booker.newPage();
  await b.goto(BASE + "/pos", { waitUntil: "networkidle" });
  await b.getByRole("tab", { name: "Orders" }).click();
  const voidButtons = await b.locator("main li").getByRole("button", { name: "Void", exact: true }).count();
  const openCount = await b.locator("main li").getByText("Open tab", { exact: true }).count();
  check("booker UI: Void only on open orders", voidButtons === openCount, `${voidButtons} void buttons, ${openCount} open`);
  await b.getByRole("button", { name: "Add items" }).first().click();
  await b.getByRole("button", { name: /^Add Garlic Rice/ }).click();
  await b.getByRole("button", { name: /^Add to order #/ }).click();
  await b.waitForTimeout(800);
  check("booker UI: add items to open tab", /Added to order #\d+\. New total ₱225\.00/.test(await b.getByRole("status").first().innerText()), await b.getByRole("status").first().innerText());
  await b.goto(BASE + "/banquets", { waitUntil: "networkidle" });
  check("booker UI: no Venues tab", await b.getByRole("tab", { name: "Venues" }).count() === 0);
  await b.getByRole("button", { name: /Reyes Debut/ }).click();
  check("booker UI: no Delete in event detail", await b.getByRole("dialog").getByRole("button", { name: "Delete" }).count() === 0);
  await b.getByRole("dialog").getByLabel("Amount").fill("2500");
  await b.getByRole("dialog").getByRole("button", { name: "Add payment" }).click();
  await b.waitForTimeout(800);
  check("booker UI: payment updates balance to ₱7,500", /Balance\s*₱7,500\.00/i.test(await b.getByRole("dialog").innerText()));
  await b.screenshot({ path: "addon-banquet-detail.png" });
  await b.keyboard.press("Escape");
  await b.getByRole("button", { name: "New event" }).click();
  await b.getByRole("dialog").getByRole("textbox").first().fill("Santos Christening");
  const d = b.getByRole("dialog");
  await d.locator('input[type="date"]').fill(future);
  await d.locator('input[type="time"]').first().fill("18:00");
  await d.locator('input[type="time"]').last().fill("21:00");
  await d.locator("select").nth(1).selectOption("CONFIRMED");
  await d.getByRole("button", { name: "Add event" }).click();
  await b.waitForTimeout(800);
  const dlgAlert = await b.getByRole("dialog").getByRole("alert").innerText().catch(() => "none");
  check("booker UI: clash shown inside the dialog", /already booked for Reyes Debut/.test(dlgAlert), dlgAlert);
  await b.screenshot({ path: "addon-banquet-clash.png" });
  await b.keyboard.press("Escape");
  await b.close();

  const o = await C.owner.newPage();
  await o.goto(BASE + "/banquets", { waitUntil: "networkidle" });
  await o.screenshot({ path: "addon-banquets.png", fullPage: true });
  await o.getByRole("tab", { name: "Venues" }).click();
  check("owner UI: Venues tab lists the venue", await o.getByText("Garden Pavilion").isVisible());
  await o.screenshot({ path: "addon-venues.png" });
  await o.close();

  const m = await ctxFor(U.owner, { width: 390, height: 844 });
  const mp = await m.newPage();
  for (const path of ["/pos", "/pos/menu", "/banquets"]) {
    await mp.goto(BASE + path, { waitUntil: "networkidle" });
    const over = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`mobile ${path}: no sideways scroll`, over <= 0, "overflow=" + over);
    await mp.screenshot({ path: `addon-mobile-${path.replace(/\//g, "_")}.png`, fullPage: path === "/pos" });
  }
  const gridBox = await (async () => { await mp.goto(BASE + "/pos", { waitUntil: "networkidle" }); const a = await mp.getByRole("button", { name: /^Add Chicken Adobo/ }).boundingBox(); const c = await mp.getByRole("heading", { name: "Current order" }).boundingBox(); return a && c && a.y < c.y; })();
  check("mobile POS: menu above cart", gridBox);
  await m.close();
}
console.log(results.join("\n"));
console.log(results.filter((r) => r.startsWith("PASS")).length + " pass, " + results.filter((r) => r.startsWith("FAIL")).length + " fail");
await browser.close();
