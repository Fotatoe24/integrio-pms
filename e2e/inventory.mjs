import { chromium } from "playwright-core";
import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const MOCK = "http://localhost:54321";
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
  let json = null; let text = "";
  try { text = await r.text(); json = JSON.parse(text); } catch {}
  return { status: r.status(), json, text, headers: r.headers() };
}
const fx = async (t) => (await fetch(`${MOCK}/__fixtures/${t}`)).json();
const navLabels = async (page) => page.locator("#app-sidebar nav a").allInnerTexts().then((a) => a.map((s) => s.trim()));
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/* ── 1. Off by default ── */
{
  const s = await api("owner", "GET", "/api/account/settings");
  check("off: settings inventoryEnabled false", s.json?.inventoryEnabled === false, JSON.stringify(s.json));
  const p = await C.owner.newPage();
  await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
  check("off: no Inventory links for owner", !(await navLabels(p)).some((l) => /Inventory|Stock items/.test(l)));
  await p.goto(BASE + "/inventory", { waitUntil: "networkidle" });
  check("off: /inventory shows the notice", await p.getByText("Inventory isn't turned on").isVisible());
  await p.goto(BASE + "/inventory/items", { waitUntil: "networkidle" });
  check("off: /inventory/items shows the notice", await p.getByText("Inventory isn't turned on").isVisible());
  await p.close();
  for (const u of ["/api/inventory", "/api/inventory/items", "/api/inventory/movements", "/api/inventory/counts", "/api/inventory/unit?propertyId=p1"]) {
    const r = await api("owner", "GET", u);
    check(`off: ${u} 403`, r.status === 403, String(r.status));
  }
  const h = await C.hk.newPage();
  await h.goto(BASE + "/housekeeping", { waitUntil: "networkidle" });
  check("off: housekeeping has no Stock count link", !(await navLabels(h)).some((l) => /Stock count/.test(l)));
  await h.getByRole("button", { name: "Checklist", exact: true }).click();
  await h.waitForTimeout(800);
  check("off: no inventory panel in housekeeping", (await h.getByText(/^Inventory in /).count()) === 0);
  await h.close();
  const rf = await api("owner", "GET", "/api/owner/redflags");
  check("off: no inventory red flags", !/LOW_STOCK|UNIT_SHORT|ITEM_MISSING|COUNT_TO_REVIEW/.test(JSON.stringify(rf.json)), String(rf.status));
  const own = await api("owner", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_inventory", value: true });
  check("owner can't use the admin switch", own.status === 403, String(own.status));
}

/* ── 2. Admin switches it on ── */
{
  const p = await C.admin.newPage();
  await p.goto(BASE + "/admin/accounts", { waitUntil: "networkidle" });
  const sw = p.getByRole("switch", { name: "Inventory for Louis Owner" });
  check("admin has an Inventory switch", (await sw.count()) === 1);
  await sw.click();
  await p.waitForTimeout(700);
  check("Inventory switch on", (await sw.getAttribute("aria-checked")) === "true");
  await p.screenshot({ path: "inv-admin.png" });
  await p.goto(BASE + "/admin", { waitUntil: "networkidle" });
  check("activity says turned Inventory on", /turned Inventory on for\s*Louis Owner/.test(await p.locator("main").innerText()));
  const acc = await api("admin", "GET", "/api/admin/accounts");
  const body = JSON.stringify(acc.json);
  check("admin API carries no inventory data", !/InventoryItem|cost_per_unit|Bath towel/.test(body));
  await p.close();
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_inventory", value: true });
}

/* ── 3. Setup: items, default locations, pars ── */
let towel, shampoo, remote, storage, laundry;
{
  const g = await api("owner", "GET", "/api/inventory/items");
  storage = g.json?.locations?.find((l) => l.kind === "STORAGE");
  laundry = g.json?.locations?.find((l) => l.kind === "LAUNDRY");
  check("default Main storage + Laundry created", storage?.name === "Main storage" && laundry?.name === "Laundry", JSON.stringify(g.json?.locations));
  const add = async (fields) => (await api("owner", "POST", "/api/inventory/items", { kind: "item", ...fields })).json?.item;
  towel = await add({ name: "Bath towel", itemKind: "LINEN", category: "Bath", uom: "pcs", costPerUnit: 250, reorderLevel: 10 });
  shampoo = await add({ name: "Shampoo sachet", itemKind: "CONSUMABLE", category: "Toiletries", uom: "pcs", costPerUnit: 12, reorderLevel: 20 });
  remote = await add({ name: "TV remote", itemKind: "ASSET", category: "Appliances", uom: "pcs", costPerUnit: 400 });
  check("items created", !!towel?.id && !!shampoo?.id && !!remote?.id, JSON.stringify(towel));
  const bad = await api("owner", "POST", "/api/inventory/items", { kind: "item", name: "", itemKind: "LINEN" });
  check("item without a name rejected", bad.status === 400, String(bad.status));
  const pars = await api("owner", "PUT", "/api/inventory/items", {
    pars: [
      { itemId: towel.id, propertyId: "p1", parQty: 4 },
      { itemId: towel.id, propertyId: "p2", parQty: 4 },
      { itemId: shampoo.id, propertyId: "p1", parQty: 6 },
      { itemId: remote.id, propertyId: "p1", parQty: 1 },
    ],
  });
  check("par levels saved", pars.status === 200, `${pars.status} ${pars.text.slice(0, 120)}`);
  const badPar = await api("owner", "PUT", "/api/inventory/items", { pars: [{ itemId: towel.id, propertyId: "not-mine", parQty: 3 }] });
  check("par for a foreign unit rejected", badPar.status >= 400, String(badPar.status));
  const again = await api("owner", "PUT", "/api/inventory/items", { pars: [{ itemId: towel.id, propertyId: "p2", parQty: 5 }] });
  const p2 = (await fx("InventoryPar")).filter((x) => x.item_id === towel.id && x.property_id === "p2");
  check("par upsert updates in place", again.status === 200 && p2.length === 1 && p2[0].par_qty === 5, JSON.stringify(p2));
  await api("owner", "PUT", "/api/inventory/items", { pars: [{ itemId: towel.id, propertyId: "p2", parQty: 4 }] });
}

/* ── 4. Receive 20 towels, with an expense ── */
{
  const before = (await fx("ExpenseNote")).length;
  const r = await api("owner", "POST", "/api/inventory/movements", {
    recordExpense: true,
    lines: [
      { type: "RECEIVE", itemId: towel.id, qty: 20, toKind: "STORAGE", toId: storage.id, unitCost: 260, supplier: "Linen Co" },
      { type: "RECEIVE", itemId: shampoo.id, qty: 30, toKind: "STORAGE", toId: storage.id, unitCost: 12, supplier: "Linen Co" },
      { type: "RECEIVE", itemId: remote.id, qty: 2, toKind: "STORAGE", toId: storage.id },
    ],
  });
  check("receive ok", r.status === 200 && r.json?.results?.every((x) => x.ok), `${r.status} ${r.text.slice(0, 200)}`);
  const notes = await fx("ExpenseNote");
  const note = notes[notes.length - 1];
  check("one supplies expense for the delivery", notes.length === before + 1 && note.category === "supplies" && note.amount === 20 * 260 + 30 * 12 + 2 * 400,
    JSON.stringify(note));
  check("expense names the items and supplier", /20 × Bath towel/.test(note.content) && /Linen Co/.test(note.content), note.content);
  const item = (await fx("InventoryItem")).find((i) => i.id === towel.id);
  check("receive updates cost per unit", Number(item.cost_per_unit) === 260, String(item.cost_per_unit));
  const toUnit = await api("owner", "POST", "/api/inventory/movements", { lines: [{ type: "RECEIVE", itemId: towel.id, qty: 1, toKind: "UNIT", toId: "p1" }] });
  check("receive into a unit rejected", toUnit.status === 400 && /storage/.test(toUnit.json?.error), `${toUnit.status} ${toUnit.json?.error}`);
}

/* ── 5. 20 → transfer 4 → 4 in unit; 409 on over-transfer ── */
const stockOf = async (itemId, kind, id) => (await fx("InventoryStock")).find((s) => s.item_id === itemId && s.location_kind === kind && s.location_id === id)?.qty ?? 0;
{
  const t = await api("owner", "POST", "/api/inventory/movements", { lines: [{ type: "TRANSFER", itemId: towel.id, qty: 4, fromKind: "STORAGE", fromId: storage.id, toKind: "UNIT", toId: "p1" }] });
  check("transfer 4 towels to Seaview Loft", t.status === 200, `${t.status} ${t.text.slice(0, 150)}`);
  check("storage 16, unit 4", (await stockOf(towel.id, "STORAGE", storage.id)) === 16 && (await stockOf(towel.id, "UNIT", "p1")) === 4);
  const o = await api("owner", "POST", "/api/inventory/movements", { lines: [{ type: "TRANSFER", itemId: towel.id, qty: 100, fromKind: "STORAGE", fromId: storage.id, toKind: "UNIT", toId: "p2" }] });
  check("over-transfer is 409 with what's there", o.status === 409 && o.json?.error === "Only 16 pcs of Bath towel at Main storage.", `${o.status} ${o.json?.error}`);
  check("over-transfer moved nothing", (await stockOf(towel.id, "STORAGE", storage.id)) === 16);
  const same = await api("owner", "POST", "/api/inventory/movements", { lines: [{ type: "TRANSFER", itemId: towel.id, qty: 1, fromKind: "UNIT", fromId: "p1", toKind: "UNIT", toId: "p1" }] });
  check("same place rejected", same.status === 400, String(same.status));
  const ov = await api("owner", "GET", "/api/inventory");
  check("overview: towel storage 16", ov.json?.stock?.some((s) => s.item_id === towel.id && s.location_kind === "STORAGE" && s.qty === 16));
  check("overview: p1 short (shampoo, remote), p2 short", !!ov.json?.unitShort?.p1?.length && !!ov.json?.unitShort?.p2?.length, JSON.stringify(ov.json?.unitShort));
  check("overview: owner sees value", typeof ov.json?.value === "number" && ov.json.value > 0, String(ov.json?.value));
}

/* ── 6. Restock to par ── */
{
  const r = await api("owner", "POST", "/api/inventory/unit", { propertyId: "p1", action: "restock_to_par" });
  check("restock p1 moves shampoo 6 + remote 1", r.status === 200 && r.json?.moved?.some((m) => m.qty === 6) && r.json?.moved?.some((m) => m.qty === 1), r.text.slice(0, 200));
  check("restock p1 leaves towels alone (at par)", !r.json?.moved?.some((m) => /towel/i.test(m.name)));
  const u = await api("owner", "GET", "/api/inventory/unit?propertyId=p1");
  check("p1 now at par", u.json?.lines?.every((l) => l.par === null || l.inUnit >= l.par), JSON.stringify(u.json?.lines));
  check("unit panel carries no costs", !/cost/i.test(u.text));
  const r2 = await api("owner", "POST", "/api/inventory/unit", { propertyId: "p2", action: "restock_to_par" });
  check("restock p2 moves 4 towels", r2.json?.moved?.some((m) => m.qty === 4), r2.text.slice(0, 200));
  check("storage towels now 12", (await stockOf(towel.id, "STORAGE", storage.id)) === 12);
  const f = await api("owner", "POST", "/api/inventory/unit", { propertyId: "p-nope", action: "restock_to_par" });
  check("restock for unknown unit 404", f.status === 404, String(f.status));
}

/* ── 7. Roles ── */
{
  const b = await api("booker", "GET", "/api/inventory");
  check("booker sees overview", b.status === 200 && b.json?.items?.length === 3, String(b.status));
  check("booker sees no costs", !/cost_per_unit/.test(b.text) && b.json?.value === undefined && b.json?.can?.seeCosts === false);
  check("booker can't receive (can.move)", !b.json?.can?.move?.includes("RECEIVE") && b.json?.can?.move?.includes("TRANSFER"));
  const rec = await api("booker", "POST", "/api/inventory/movements", { lines: [{ type: "RECEIVE", itemId: towel.id, qty: 5, toKind: "STORAGE", toId: storage.id }] });
  check("booker RECEIVE refused", rec.status >= 400 && /Only the owner can receive/.test(rec.json?.error ?? rec.json?.results?.[0]?.error), `${rec.status} ${rec.text.slice(0, 120)}`);
  const exp = await api("booker", "POST", "/api/inventory/movements", { recordExpense: true, lines: [{ type: "TRANSFER", itemId: towel.id, qty: 1, fromKind: "STORAGE", fromId: storage.id, toKind: "UNIT", toId: "p3" }] });
  check("booker can't record an expense", exp.status === 403, String(exp.status));
  const tr = await api("booker", "POST", "/api/inventory/movements", { lines: [{ type: "TRANSFER", itemId: towel.id, qty: 4, fromKind: "UNIT", fromId: "p1", toKind: "LAUNDRY", toId: laundry.id }] });
  check("booker sends p1 linens to laundry", tr.status === 200, `${tr.status} ${tr.text.slice(0, 120)}`);
  const log = await api("booker", "GET", "/api/inventory/movements");
  check("booker sees the log without costs", log.status === 200 && log.json?.movements?.length > 0 && !/"cost"|unitCost/.test(log.text), String(log.status));
  const csv = await api("booker", "GET", "/api/inventory/movements?format=csv");
  check("booker can't export CSV", csv.status === 403, String(csv.status));
  const items = await api("booker", "GET", "/api/inventory/items");
  check("booker can't open item setup", items.status === 403, String(items.status));
  const cnt = await api("booker", "GET", "/api/inventory/counts");
  check("booker can't do counts", cnt.status === 403, String(cnt.status));

  const h = await api("hk", "GET", "/api/inventory");
  check("housekeeping can't open the overview", h.status === 403, String(h.status));
  const hl = await api("hk", "GET", "/api/inventory/movements");
  check("housekeeping can't read the log", hl.status === 403, String(hl.status));
  const hu = await api("hk", "GET", "/api/inventory/unit?propertyId=p1");
  check("housekeeping reads the unit panel", hu.status === 200 && !/cost/i.test(hu.text), String(hu.status));
  const use = await api("hk", "POST", "/api/inventory/movements", { lines: [{ type: "USE", itemId: shampoo.id, qty: 2, fromKind: "UNIT", fromId: "p1" }] });
  check("housekeeping records use", use.status === 200, `${use.status} ${use.text.slice(0, 120)}`);
  const miss = await api("hk", "POST", "/api/inventory/movements", { lines: [{ type: "MISSING", itemId: remote.id, qty: 1, fromKind: "UNIT", fromId: "p1", reason: "Not in the room", bookingId: "b0" }] });
  check("housekeeping reports missing with a stay", miss.status === 200, `${miss.status} ${miss.text.slice(0, 120)}`);
  const noReason = await api("hk", "POST", "/api/inventory/movements", { lines: [{ type: "DAMAGED", itemId: towel.id, qty: 1, fromKind: "STORAGE", fromId: storage.id }] });
  check("damaged needs a reason", noReason.status === 400 && /reason/.test(noReason.json?.error), `${noReason.status} ${noReason.json?.error}`);
  const missStorage = await api("hk", "POST", "/api/inventory/movements", { lines: [{ type: "MISSING", itemId: towel.id, qty: 1, fromKind: "STORAGE", fromId: storage.id, reason: "x" }] });
  check("missing only from a unit", missStorage.status === 400, String(missStorage.status));
  const foreignStay = await api("hk", "POST", "/api/inventory/movements", { lines: [{ type: "DAMAGED", itemId: towel.id, qty: 1, fromKind: "STORAGE", fromId: storage.id, reason: "Torn", bookingId: "b-other" }] });
  check("stay from another account refused", foreignStay.status === 400, String(foreignStay.status));

  const a = await api("aud", "GET", "/api/inventory");
  check("auditor sees costs and value", a.status === 200 && typeof a.json?.value === "number" && a.json?.can?.seeCosts === true);
  check("auditor can't move stock", (a.json?.can?.move ?? []).length === 0);
  const am = await api("aud", "POST", "/api/inventory/movements", { lines: [{ type: "TRANSFER", itemId: towel.id, qty: 1, fromKind: "STORAGE", fromId: storage.id, toKind: "UNIT", toId: "p3" }] });
  check("auditor POST refused", am.status === 403, String(am.status));
  const ac = await api("aud", "GET", "/api/inventory/movements?format=csv");
  check("auditor exports CSV", ac.status === 200 && /text\/csv/.test(ac.headers["content-type"]) && /Bath towel/.test(ac.text), String(ac.status));
  const ym = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 7);
  const us = await api("aud", "GET", `/api/inventory?usage=${ym}`);
  check("auditor sees usage with costs", us.status === 200 && us.json?.usage?.total > 0, us.text.slice(0, 200));
  const bu = await api("booker", "GET", `/api/inventory?usage=${ym}`);
  check("booker can't see usage", bu.status === 403, String(bu.status));
}

/* ── 8. Blind count, review, apply ── */
let countId;
{
  const s = await api("hk", "POST", "/api/inventory/counts", { locationKind: "STORAGE", locationId: storage.id });
  countId = s.json?.count?.id;
  check("housekeeping starts a count", s.status === 201 && !!countId, `${s.status} ${s.text.slice(0, 120)}`);
  const dup = await api("owner", "POST", "/api/inventory/counts", { locationKind: "STORAGE", locationId: storage.id });
  check("second count at same place 409 with its id", dup.status === 409 && dup.json?.countId === countId, `${dup.status}`);
  const d = await api("hk", "GET", `/api/inventory/counts?id=${countId}`);
  check("blind: counter doesn't see expected", d.json?.blind === true && d.json?.lines?.length === 3 && d.json.lines.every((l) => !("expectedQty" in l)), JSON.stringify(d.json?.lines));
  const towelExpected = await stockOf(towel.id, "STORAGE", storage.id);
  const lines = d.json.lines.map((l) => ({ itemId: l.itemId, countedQty: l.itemId === towel.id ? towelExpected - 2 : null }));
  await api("hk", "PATCH", "/api/inventory/counts", { id: countId, action: "save", lines });
  const early = await api("hk", "PATCH", "/api/inventory/counts", { id: countId, action: "submit" });
  check("can't submit with items uncounted", early.status === 400 && /haven't been counted/.test(early.json?.error), early.json?.error);
  const stockNow = Object.fromEntries((await fx("InventoryStock")).filter((x) => x.location_kind === "STORAGE").map((x) => [x.item_id, x.qty]));
  const full = d.json.lines.map((l) => ({ itemId: l.itemId, countedQty: l.itemId === towel.id ? towelExpected - 2 : stockNow[l.itemId] ?? 0 }));
  const sv = await api("hk", "PATCH", "/api/inventory/counts", { id: countId, action: "save", lines: full });
  const sub = await api("hk", "PATCH", "/api/inventory/counts", { id: countId, action: "submit" });
  check("counter saves and submits", sv.status === 200 && sub.status === 200, `${sv.status} ${sub.status}`);
  const hkApply = await api("hk", "PATCH", "/api/inventory/counts", { id: countId, action: "apply" });
  check("housekeeping can't apply", hkApply.status === 403, String(hkApply.status));
  const audApply = await api("aud", "PATCH", "/api/inventory/counts", { id: countId, action: "apply" });
  check("auditor can't apply", audApply.status === 403, String(audApply.status));
  const rf = await api("owner", "GET", "/api/owner/redflags");
  check("red flag COUNT_TO_REVIEW", /COUNT_TO_REVIEW/.test(rf.text));
  const ow = await api("owner", "GET", `/api/inventory/counts?id=${countId}`);
  const tl = ow.json?.lines?.find((l) => l.itemId === towel.id);
  check("owner review shows expected and current", ow.json?.blind === false && tl?.expectedQty === towelExpected && tl?.currentQty === towelExpected && ow.json?.canApply === true, JSON.stringify(tl));
  const list = await api("owner", "GET", "/api/inventory/counts");
  check("count list shows 1 difference", list.json?.counts?.find((c) => c.id === countId)?.differences === 1);
  const hkList = await api("hk", "GET", "/api/inventory/counts");
  check("counter's list hides differences before apply", hkList.json?.counts?.find((c) => c.id === countId)?.differences === null);
  const ap = await api("owner", "PATCH", "/api/inventory/counts", { id: countId, action: "apply" });
  check("owner applies: towels −2", ap.status === 200 && ap.json?.adjusted?.length === 1 && ap.json.adjusted[0].delta === -2, ap.text);
  check("storage towels now expected−2", (await stockOf(towel.id, "STORAGE", storage.id)) === towelExpected - 2);
  const mv = (await fx("InventoryMovement")).filter((m) => m.type === "COUNT_ADJUST");
  check("one COUNT_ADJUST movement linked to the count", mv.length === 1 && mv[0].count_id === countId && mv[0].qty === 2 && mv[0].from_kind === "STORAGE");
  const twice = await api("owner", "PATCH", "/api/inventory/counts", { id: countId, action: "apply" });
  check("applying twice refused", twice.status === 400, String(twice.status));
  const ad = await api("hk", "GET", `/api/inventory/counts?id=${countId}`);
  check("after apply the counter sees the result", ad.json?.blind === false && ad.json?.lines?.find((l) => l.itemId === towel.id)?.appliedDelta === -2);
  const s2 = await api("owner", "POST", "/api/inventory/counts", { locationKind: "UNIT", locationId: "p2" });
  const dis = await api("owner", "PATCH", "/api/inventory/counts", { id: s2.json?.count?.id, action: "discard" });
  check("owner discards a count", s2.status === 201 && dis.status === 200, `${s2.status} ${dis.status}`);
}

/* ── 9. Red flags ── */
{
  // Bring towels in storage down to the reorder level (10).
  const have = await stockOf(towel.id, "STORAGE", storage.id);
  if (have > 10) await api("owner", "POST", "/api/inventory/movements", { lines: [{ type: "TRANSFER", itemId: towel.id, qty: have - 10, fromKind: "STORAGE", fromId: storage.id, toKind: "UNIT", toId: "p3" }] });
  const rf = await api("owner", "GET", "/api/owner/redflags");
  const flags = rf.json?.flags ?? [];
  check("red flag LOW_STOCK for towels", flags.some((f) => f.type === "LOW_STOCK" && /Bath towel/.test(JSON.stringify(f))), JSON.stringify(flags.filter((f) => f.type === "LOW_STOCK")));
  check("red flag UNIT_SHORT for Seaview Loft", flags.some((f) => f.type === "UNIT_SHORT" && /Seaview Loft/.test(JSON.stringify(f))));
  check("red flag ITEM_MISSING for the remote", flags.some((f) => f.type === "ITEM_MISSING" && /TV remote/.test(JSON.stringify(f))));
  check("no COUNT_TO_REVIEW once applied", !flags.some((f) => f.type === "COUNT_TO_REVIEW"));
}

/* ── 10. Cross-account isolation ── */
{
  const o = await api("owner2", "GET", "/api/inventory");
  check("owner-2 sees none of owner-1's items", o.status === 200 && o.json?.items?.length === 0 && !/Bath towel/.test(o.text), o.text.slice(0, 120));
  const mv = await api("owner2", "POST", "/api/inventory/movements", { lines: [{ type: "RECEIVE", itemId: towel.id, qty: 5, toKind: "STORAGE", toId: storage.id }] });
  check("owner-2 can't move owner-1's item", mv.status >= 400 && (await stockOf(towel.id, "STORAGE", storage.id)) === 10, `${mv.status}`);
  const un = await api("owner2", "GET", "/api/inventory/unit?propertyId=p1");
  check("owner-2 can't read owner-1's unit", un.status === 404, String(un.status));
  const cn = await api("owner2", "GET", `/api/inventory/counts?id=${countId}`);
  check("owner-2 can't open owner-1's count", cn.status === 404, String(cn.status));
  const ed = await api("owner2", "PATCH", "/api/inventory/items", { kind: "item", id: towel.id, name: "Hacked" });
  check("owner-2 can't edit owner-1's item", ed.status === 404 && (await fx("InventoryItem")).find((i) => i.id === towel.id).name === "Bath towel", String(ed.status));
  const lg = await api("owner2", "GET", "/api/inventory/movements");
  check("owner-2's log is empty", lg.json?.movements?.length === 0, String(lg.json?.total));
  const bad = await api("owner", "GET", "/api/inventory/movements?locationKind=UNIT&locationId=p1),or(owner_id.neq.x");
  // A location id that isn't the account's own never reaches the filter: refused, or an empty list.
check("location filter can't be injected", bad.status === 400 || (bad.status === 200 && bad.json?.movements?.length === 0), `${bad.status} ${bad.json?.movements?.length}`);
}

/* ── 11. Delete / deactivate rules ── */
{
  const d = await api("owner", "DELETE", `/api/inventory/items?kind=item&id=${towel.id}`);
  check("item with history can't be deleted", d.status === 409 && /Deactivate it instead/.test(d.json?.error), `${d.status} ${d.json?.error}`);
  const off = await api("owner", "PATCH", "/api/inventory/items", { kind: "location", id: laundry.id, isActive: false });
  check("location holding stock can't be deactivated", off.status === 409, String(off.status));
  const nl = await api("owner", "POST", "/api/inventory/items", { kind: "location", locationKind: "STORAGE", name: "2nd floor closet" });
  const del = await api("owner", "DELETE", `/api/inventory/items?kind=location&id=${nl.json?.location?.id}`);
  check("empty location can be deleted", nl.status < 300 && del.status === 200, `${nl.status} ${del.status}`);
}

/* ── 12. UI ── */
{
  const p = await C.owner.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/owner", { waitUntil: "networkidle" });
  const labels = await navLabels(p);
  check("owner nav has Inventory + Stock items", labels.includes("Inventory") && labels.includes("Stock items"), labels.join(","));
  await p.goto(BASE + "/inventory", { waitUntil: "networkidle" });
  const main = await p.locator("main").innerText();
  // Stat labels are styled in capitals, which innerText reports.
check("overview stat cards", /Items tracked/i.test(main) && /Low stock/i.test(main) && /Units below par/i.test(main) && /Linens at laundry/i.test(main) && /Inventory value/i.test(main), main.slice(0, 200));
  check("value in pesos", /₱[\d,]+\.\d\d/.test(main));
  check("stock table shows Bath towel with LINEN pill", (await p.getByRole("cell", { name: /Bath towel/ }).count()) > 0 && /Linen/.test(main));
  await p.screenshot({ path: "inv-stock.png", fullPage: true });
  await p.getByRole("button", { name: /Bath towel/ }).first().click();
  check("expand row shows per-unit qty with par", /Seaview Loft/.test(await p.locator("table").first().innerText()));
  await p.getByRole("tab", { name: "Units" }).click();
  await p.waitForTimeout(300);
  check("units tab cards", await p.getByText("Seaview Loft").first().isVisible());
  await p.screenshot({ path: "inv-units.png", fullPage: true });
  await p.getByRole("tab", { name: "Movements" }).click();
  await p.waitForTimeout(800);
  const log = await p.locator("main").innerText();
  check("movements tab lists moves with Manila time", /Received/.test(log) && /Count adjustment|Adjust/i.test(log) && /(AM|PM)/.test(log), log.slice(0, 200));
  check("movements tab has CSV export for owner", (await p.getByRole("link", { name: /Export CSV/ }).count()) === 1);
  await p.screenshot({ path: "inv-moves.png", fullPage: true });
  await p.getByRole("tab", { name: "Usage" }).click();
  await p.waitForTimeout(800);
  check("usage tab shows cost per stay", /Cost per stay/i.test(await p.locator("main").innerText()));
  await p.screenshot({ path: "inv-usage.png", fullPage: true });

  // Receive through the dialog.
  await p.getByRole("button", { name: /Receive stock/ }).click();
  const dlg = p.getByRole("dialog");
  check("receive dialog opens", await dlg.isVisible());
  await p.screenshot({ path: "inv-receive.png" });
  await dlg.locator("select").filter({ has: p.locator("option", { hasText: "Shampoo sachet" }) }).first().selectOption({ label: "Shampoo sachet" });
  const before = await stockOf(shampoo.id, "STORAGE", storage.id);
  await dlg.getByRole("button", { name: /^(Receive|Save|Record)/ }).last().click();
  await p.waitForTimeout(1200);
  check("receive via dialog adds stock", (await stockOf(shampoo.id, "STORAGE", storage.id)) === before + 1, `${before} → ${await stockOf(shampoo.id, "STORAGE", storage.id)}`);

  // Over-transfer through the dialog keeps the line with its error.
  await p.getByRole("button", { name: /^Transfer$/ }).click();
  const t = p.getByRole("dialog");
  const selects = t.locator("select");
  await selects.nth(0).selectOption({ label: "Main storage" });
  await selects.nth(1).selectOption({ label: "Garden Studio" });
  await t.locator("select").filter({ has: p.locator("option", { hasText: "Bath towel" }) }).last().selectOption({ label: "Bath towel" });
  await t.getByRole("spinbutton").first().fill("999");
  await t.getByRole("button", { name: /^Transfer/ }).last().click();
  await p.waitForTimeout(1000);
  check("over-transfer error shown in the dialog", /Only 10 pcs of Bath towel at Main storage/.test(await t.innerText()), (await t.innerText()).slice(0, 300));
  await p.screenshot({ path: "inv-transfer-409.png" });
  await p.keyboard.press("Escape");

  await p.goto(BASE + "/inventory/items", { waitUntil: "networkidle" });
  check("items page lists items", await p.getByText("TV remote").first().isVisible());
  await p.screenshot({ path: "inv-items.png", fullPage: true });
  await p.getByRole("tab", { name: "Par levels" }).click();
  const cell = p.getByRole("textbox", { name: "Par for Bath towel in City Suite 21F" });
  await cell.fill("3");
  check("par change shows unsaved count", await p.getByText("1 unsaved change").isVisible());
  await p.screenshot({ path: "inv-pars.png", fullPage: true });
  await p.getByRole("button", { name: "Save par levels" }).click();
  await p.waitForTimeout(800);
  check("par saved from the grid", (await fx("InventoryPar")).some((x) => x.item_id === towel.id && x.property_id === "p3" && x.par_qty === 3));
  await p.getByRole("tab", { name: "Locations" }).click();
  check("locations tab", await p.getByText("Laundries").isVisible());

  await p.goto(BASE + "/inventory/count", { waitUntil: "networkidle" });
  check("count page shows past count", /Applied/.test(await p.locator("main").innerText()));
  await p.getByRole("button", { name: /Start a count/ }).click();
  await p.getByRole("dialog").locator("select").selectOption({ label: "Seaview Loft" });
  await p.getByRole("button", { name: "Start counting" }).click();
  await p.waitForURL(/[?&]id=/, { timeout: 10000 }).catch(() => {});
  await p.getByText(/left to count/).first().waitFor({ timeout: 10000 }).catch(() => {});
  check("count sheet opens with ?id", /id=/.test(p.url()) && (await p.getByText(/left to count/).isVisible()), p.url());
  await p.getByRole("button", { name: "None here" }).first().click();
  check("owner sees expected qty while counting", /Expected/.test(await p.locator("main").innerText()));
  await p.screenshot({ path: "inv-count.png", fullPage: true });
  check("no page errors (owner)", errs.length === 0, errs.join(" | "));
  await p.close();

  // Booker: no costs in the UI, no receive.
  const b = await C.booker.newPage();
  await b.goto(BASE + "/inventory", { waitUntil: "networkidle" });
  const bm = await b.locator("main").innerText();
  check("booker UI: no value card, no Receive, no ₱", !/Inventory value/.test(bm) && (await b.getByRole("button", { name: /Receive stock/ }).count()) === 0 && !/₱/.test(bm));
  await b.getByRole("tab", { name: "Movements" }).click();
  await b.waitForTimeout(800);
  check("booker UI: no cost column / CSV", !/₱/.test(await b.locator("main").innerText()) && (await b.getByRole("link", { name: /Export CSV/ }).count()) === 0);
  check("booker UI: no Usage tab", (await b.getByRole("tab", { name: "Usage" }).count()) === 0);
  await b.goto(BASE + "/inventory/items", { waitUntil: "networkidle" });
  check("booker redirected away from /inventory/items", !/\/inventory\/items/.test(b.url()), b.url());
  await b.close();

  // Housekeeping: panel in the Checklist tab, Stock count link.
  const h = await (await ctxFor(U.hk, { width: 390, height: 844 })).newPage();
  const herr = [];
  h.on("pageerror", (e) => herr.push(e.message));
  await h.goto(BASE + "/housekeeping", { waitUntil: "networkidle" });
  await h.getByRole("button", { name: "Checklist", exact: true }).click();
  await h.getByRole("button", { name: "Seaview Loft" }).first().click();
  await h.waitForTimeout(1200);
  check("housekeeping panel shows", await h.getByText("Inventory in Seaview Loft").isVisible());
  check("panel has no costs", !/₱|cost/i.test(await h.getByRole("region", { name: "Unit inventory" }).innerText({ timeout: 5000 }).catch(() => "MISSING cost")));
  check("panel steppers are 44px", (await h.getByRole("button", { name: /^More / }).first().boundingBox())?.height >= 44);
  check("mobile housekeeping fits", (await overflow(h)) <= 0, String(await overflow(h)));
  await h.screenshot({ path: "inv-hk-mobile.png", fullPage: true });
  const usedBefore = (await fx("InventoryMovement")).filter((m) => m.type === "USE").length;
  const more = h.getByRole("button", { name: "More Shampoo sachet used" });
  if (await more.count()) {
    await more.click();
    await h.getByRole("button", { name: "Record use" }).click();
    await h.waitForTimeout(1000);
  }
  check("panel records use", (await fx("InventoryMovement")).filter((m) => m.type === "USE").length === usedBefore + 1);
  await h.getByRole("button", { name: /Damaged \/ missing/ }).click();
  check("damage dialog opens from the panel", await h.getByRole("dialog").isVisible());
  await h.screenshot({ path: "inv-hk-damage.png" });
  await h.keyboard.press("Escape");
  await h.goto(BASE + "/inventory/count", { waitUntil: "networkidle" });
  check("housekeeping count page fits mobile", (await overflow(h)) <= 0);
  await h.screenshot({ path: "inv-count-mobile.png", fullPage: true });
  check("no page errors (housekeeping)", herr.length === 0, herr.join(" | "));

  const m = await (await ctxFor(U.owner, { width: 390, height: 844 })).newPage();
  for (const path of ["/inventory", "/inventory/items", "/inventory/count"]) {
    await m.goto(BASE + path, { waitUntil: "networkidle" });
    const o = await overflow(m);
    check(`mobile ${path} has no sideways scroll`, o <= 0, String(o));
    await m.screenshot({ path: `inv-mobile${path.replace(/\//g, "_")}.png`, fullPage: true });
  }
}

console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} pass, ${results.filter((r) => r.startsWith("FAIL")).length} fail`);
await browser.close();
