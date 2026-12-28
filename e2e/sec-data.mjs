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
const fx = async (t) => (await (await fetch("http://localhost:54321/__fixtures/" + t)).json());
U.off = { id: "u-off", name: "Off Booker", email: "off@example.com", role: "booker", owner_id: "owner-2" };
C.off = await ctxFor(U.off);
const anon = await browser.newContext();
const anonApi = async (method, url, data) => { const r = await anon.request.fetch(BASE + url, { method, data, failOnStatusCode: false }); let json = null; try { json = await r.json(); } catch {} return { status: r.status(), json }; };
const iso = (d, h) => { const x = new Date(Date.now() + d * 86400000); x.setUTCHours(h, 0, 0, 0); return x.toISOString(); };
const booking = (o = {}) => ({ propertyId: "p1", guestName: "Test Guest", guestCount: 2, stayType: "Day (Long) 2PM-11AM", checkIn: iso(200, 6), checkOut: iso(201, 3), status: "CONFIRMED", source: "DIRECT", totalFee: 2500, ...o });

/* ── Bookings ── */
check("bookings: no session → 401", (await anonApi("POST", "/api/bookings", { booking: booking() })).status === 401);
check("bookings: auditor → 403", (await api("aud", "POST", "/api/bookings", { booking: booking() })).status === 403);
check("bookings: other account's booker can't book our unit", (await api("off", "POST", "/api/bookings", { booking: booking() })).status === 404);
const created = await api("booker", "POST", "/api/bookings", { booking: booking(), payments: [{ type: "DOWNPAYMENT", amount: 1000, method: "Cash" }] });
check("bookings: booker creates a booking", created.status === 200 && !!created.json?.id, JSON.stringify(created.json));
const bk = (await fx("Booking")).find((b) => b.id === created.json?.id);
check("bookings: saved with checked fields only", bk?.guestName === "Test Guest" && bk?.propertyId === "p1" && !("owner_id" in bk));
check("bookings: payment saved with it", (await fx("Payment")).some((p) => p.bookingId === created.json?.id && p.amount === 1000 && p.status === "PAID"));
const clash = await api("booker", "POST", "/api/bookings", { booking: booking({ guestName: "Clash" }) });
check("bookings: clash refused on the server (409)", clash.status === 409 && /Fully booked/.test(clash.json?.error), clash.status + " " + clash.json?.error);
check("bookings: cancelled stay doesn't count as a clash", (await api("booker", "POST", "/api/bookings", { booking: booking({ guestName: "Cancelled one", status: "CANCELLED" }) })).status === 200);
check("bookings: other account can't edit ours", (await api("off", "PATCH", "/api/bookings", { id: created.json.id, status: "CANCELLED" })).status === 404);
check("bookings: can't move a booking onto another account's unit", (await api("booker", "PATCH", "/api/bookings", { id: created.json.id, booking: booking({ propertyId: "p-other" }) })).status === 404);
check("bookings: bad status refused", (await api("booker", "PATCH", "/api/bookings", { id: created.json.id, status: "HACKED" })).status === 400);
check("bookings: status change", (await api("hk", "PATCH", "/api/bookings", { id: created.json.id, status: "CHECKED_IN" })).status === 200 && (await fx("Booking")).find((b) => b.id === created.json.id)?.status === "CHECKED_IN");
check("bookings: night cleaning note lands in our account", (await api("booker", "PATCH", "/api/bookings", { id: created.json.id, booking: booking({ status: "CHECKED_IN" }), nightCleaning: true })).status === 200 && (await fx("ExpenseNote")).some((n) => /Night cleaning — Test Guest/.test(n.content) && n.owner_id === "owner-1" && n.created_by === "u-booker"));
check("bookings: other account can't delete ours", (await api("off", "DELETE", `/api/bookings?id=${created.json.id}`)).status === 404);
check("bookings: delete", (await api("owner", "DELETE", `/api/bookings?id=${created.json.id}`)).status === 200 && !(await fx("Booking")).some((b) => b.id === created.json.id));

/* ── Payments (owners only) ── */
const pb = { bookingId: "b0", type: "FULL", amount: 500, status: "PAID" };
check("payments: booker → 403", (await api("booker", "POST", "/api/payments", pb)).status === 403);
check("payments: housekeeping → 403", (await api("hk", "POST", "/api/payments", pb)).status === 403);
check("payments: unknown booking → 404", (await api("owner", "POST", "/api/payments", { ...pb, bookingId: "nope" })).status === 404);
const np = await api("owner", "POST", "/api/payments", pb);
check("payments: owner adds one", np.status === 200 && !!np.json?.payment?.id, JSON.stringify(np.json));
check("payments: bad amount refused", (await api("owner", "POST", "/api/payments", { ...pb, amount: -5 })).status === 400);
check("payments: mark paid", (await api("owner", "PATCH", "/api/payments", { id: np.json.payment.id, markPaid: true })).status === 200);
check("payments: delete", (await api("owner", "DELETE", `/api/payments?id=${np.json.payment.id}`)).status === 200);

/* ── Expense notes ── */
const hkNote = await api("hk", "POST", "/api/expense-notes", { content: "Mop heads", category: "supplies", amount: 300, owner_id: "owner-2", created_by: "u-off" });
const hn = (await fx("ExpenseNote")).find((n) => n.id === hkNote.json?.note?.id);
check("notes: housekeeping adds; account and author from the session", hn?.owner_id === "owner-1" && hn?.created_by === "u-hk", JSON.stringify(hn));
check("notes: auditor can't delete someone else's", (await api("aud", "DELETE", `/api/expense-notes?id=${hn.id}`)).status === 403);
check("notes: other account can't see or delete ours", (await api("off", "DELETE", `/api/expense-notes?id=${hn.id}`)).status === 404 && !(await api("off", "GET", "/api/expense-notes")).json?.notes?.some((n) => n.owner_id === "owner-1"));
check("notes: author edits own", (await api("hk", "PATCH", "/api/expense-notes", { id: hn.id, content: "Mop heads x2", category: "supplies", amount: 600 })).status === 200);
check("notes: owner deletes any in the account", (await api("owner", "DELETE", `/api/expense-notes?id=${hn.id}`)).status === 200);
check("notes: empty content refused", (await api("hk", "POST", "/api/expense-notes", { content: "  " })).status === 400);

/* ── Owner routes ── */
check("owner data: booker → 403", (await api("booker", "GET", "/api/owner/data")).status === 403);
const od = await api("owner", "GET", "/api/owner/data");
check("owner data: only our account", od.status === 200 && od.json.employees.every((e) => e.id !== "u-off") && od.json.properties.length > 0, JSON.stringify(od.json?.employees?.map((e) => e.id)));
check("owner data: no password or temp_password", !JSON.stringify(od.json).match(/temp_password|"password"|reset_token/));
check("employees: can't revoke another account's staff", (await api("owner", "PATCH", "/api/owner/employees", { id: "u-off", action: "revoke" })).status === 404);
check("employees: can't revoke yourself", (await api("owner", "PATCH", "/api/owner/employees", { id: "owner-1", action: "revoke" })).status === 404);
check("employees: revoke + reactivate own staff", (await api("owner", "PATCH", "/api/owner/employees", { id: "u-hk", action: "revoke" })).status === 200 && (await fx("User")).find((u) => u.id === "u-hk").status === "revoked" && (await api("owner", "PATCH", "/api/owner/employees", { id: "u-hk", action: "reactivate" })).status === 200);
check("employees: booker can't use it", (await api("booker", "PATCH", "/api/owner/employees", { id: "u-hk", action: "revoke" })).status === 403);
const rc = await api("owner", "POST", "/api/owner/receivers", { name: "Ate Rosa", owner_id: "owner-2" });
check("receivers: add (our account)", rc.status === 200 && (await fx("Receiver")).find((r) => r.id === rc.json?.receiver?.id)?.owner_id === "owner-1");
check("receivers: remove", (await api("owner", "DELETE", `/api/owner/receivers?id=${rc.json.receiver.id}`)).status === 200);

/* ── Auditor ── */
check("auditor data: housekeeping → 403", (await api("hk", "GET", "/api/auditor/data")).status === 403);
const ad = await api("aud", "GET", "/api/auditor/data");
check("auditor data: loads", ad.status === 200 && Array.isArray(ad.json.bookings) && Array.isArray(ad.json.expenseNotes));

/* ── Settings auto-sync ── */
check("auto-sync: booker can't switch it", (await api("booker", "PATCH", "/api/properties", { id: "p1", autoSyncEnabled: false })).status === 403);
check("auto-sync: owner switches it", (await api("owner", "PATCH", "/api/properties", { id: "p1", autoSyncEnabled: false })).status === 200 && (await fx("Property")).find((p) => p.id === "p1").autoSyncEnabled === false);

/* ── Signup ── */
const su = await anonApi("POST", "/api/auth/signup", { name: "New Owner", email: " New.Owner@Example.com ", password: "Secret123!", role: "SUPER_ADMIN" });
const nu = (await fx("User")).find((u) => u.email === "new.owner@example.com");
check("signup: creates an owner (role set by the server)", su.status === 200 && nu?.role === "owner", su.status + " " + JSON.stringify(su.json) + " " + nu?.role);
check("signup: password stored hashed", /^\$2[aby]\$/.test(nu?.password ?? ""));
check("signup: duplicate email → 409", (await anonApi("POST", "/api/auth/signup", { name: "X", email: "ANA@example.com", password: "Secret123!" })).status === 409);
check("signup: short password → 400", (await anonApi("POST", "/api/auth/signup", { name: "X", email: "x2@example.com", password: "short" })).status === 400);

/* ── The browser never talks to Supabase ── */
for (const [who, path, wait] of [["owner", "/owner", "Revenue|Bookings|Units"], ["owner", "/owner/employees", "Ana Booker"], ["owner", "/owner/receivers", "Ana"], ["aud", "/auditor", "Toiletries"], ["hk", "/housekeeping", "Rosa|Today|Schedule"], ["booker", "/dashboard/bookings", "Booking"], ["owner", "/dashboard/financials", "Payment|Financial"], ["owner", "/settings", "Settings|iCal"]]) {
  const p = await C[who].newPage();
  const direct = []; const errs = [];
  p.on("request", (r) => { if (r.url().startsWith("http://localhost:54321")) direct.push(r.url()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + path, { waitUntil: "networkidle" });
  await p.waitForTimeout(800);
  const body = await p.locator("main").innerText().catch(() => "");
  check(`${path} (${who}): loads with no direct Supabase calls`, direct.length === 0 && new RegExp(wait, "i").test(body) && errs.length === 0, `direct=${direct.length} errs=${errs.join("|").slice(0, 120)} text=${body.slice(0, 80)}`);
  await p.close();
}

/* ── UI flows ── */
{
  const p = await C.owner.newPage();
  let native = 0; p.on("dialog", (d) => { native++; d.dismiss(); });
  await p.goto(BASE + "/owner/employees", { waitUntil: "networkidle" });
  await p.getByText("Rosa Housekeeper").first().waitFor();
  await p.getByRole("group").first().count(); // settle
  await p.locator("summary[aria-label='More actions for Rosa Housekeeper']").click();
  await p.getByRole("button", { name: "Remove permanently…" }).click();
  const d = p.getByRole("dialog");
  check("employees UI: remove asks in-app, names the person", /Remove Rosa Housekeeper for good\?/.test(await d.innerText()));
  await d.getByRole("button", { name: "Remove Rosa Housekeeper" }).click();
  await p.waitForTimeout(700);
  check("employees UI: removed", !(await fx("User")).some((u) => u.id === "u-hk"));
  check("employees UI: toast confirms", /Rosa Housekeeper removed/.test(await p.getByRole("status").innerText().catch(() => "")));
  check("employees UI: no native pop-ups", native === 0);

  const a = await C.aud.newPage();
  await a.goto(BASE + "/auditor", { waitUntil: "networkidle" });
  check("auditor UI: shows expense notes from the API", /Toiletries restock/.test(await a.locator("main").innerText()));
}
console.log(results.join("\n"));
await browser.close();
