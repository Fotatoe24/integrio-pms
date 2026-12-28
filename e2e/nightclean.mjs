// Night cleaning on booking edits: ticking it again must not add a second ₱300.
import { SignJWT } from "jose";
const BASE = "http://localhost:3917", MOCK = "http://localhost:54321";
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const owner = await new SignJWT({ id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" })
  .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
async function call(method, body) {
  const r = await fetch(BASE + "/api/bookings", { method, headers: { "content-type": "application/json", cookie: `auth-token=${owner}` }, body: JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const notes = async (frag) => (await (await fetch(`${MOCK}/__fixtures/ExpenseNote`)).json()).filter((n) => n.category === "cleaning" && n.content.includes(frag));
const NIGHT = "Night (Short) 9PM-7AM";
const bk = (name, extra = {}) => ({ propertyId: "p2", guestName: name, checkIn: at("2027-05-10", "21:00"), checkOut: at("2027-05-11", "07:00"), stayType: NIGHT, status: "CONFIRMED", totalFee: 1200, ...extra });

// New booking with night cleaning: one expense.
const a = await call("POST", { booking: bk("Nina Clean"), nightCleaning: true });
check("new booking with night cleaning saves", a.status === 200, JSON.stringify(a.json));
check("…adds one ₱300 expense", (await notes("Nina Clean")).length === 1 && (await notes("Nina Clean"))[0].amount === 300);

// Edit with it still ticked: no second one.
const e1 = await call("PATCH", { id: a.json.id, booking: bk("Nina Clean", { notes: "late arrival" }), payments: [], nightCleaning: true });
check("edit with night cleaning ticked saves", e1.status === 200, JSON.stringify(e1.json));
check("…says it was already there", e1.json?.nightCleaning === "already");
check("…and adds no second expense", (await notes("Nina Clean")).length === 1, String((await notes("Nina Clean")).length));

// Rename the guest on the edit: still found under the old label.
const e2 = await call("PATCH", { id: a.json.id, booking: bk("Nina Cleaner"), payments: [], nightCleaning: true });
check("rename + ticked: saved", e2.status === 200);
check("…old expense recognised, none added", e2.json?.nightCleaning === "already" && (await notes("Nina Clean")).length === 1);

// Edit without ticking: nothing happens.
const e3 = await call("PATCH", { id: a.json.id, booking: bk("Nina Cleaner"), payments: [] });
check("edit without night cleaning adds nothing", e3.status === 200 && e3.json?.nightCleaning === undefined && (await notes("Nina Clean")).length === 1);

// A booking that never had one gets it added on edit.
const b = await call("POST", { booking: bk("Omar Later", { checkIn: at("2027-05-12", "21:00"), checkOut: at("2027-05-13", "07:00") }) });
check("booking without night cleaning: none", b.status === 200 && (await notes("Omar Later")).length === 0);
const e4 = await call("PATCH", { id: b.json.id, booking: bk("Omar Later", { checkIn: at("2027-05-12", "21:00"), checkOut: at("2027-05-13", "07:00") }), payments: [], nightCleaning: true });
check("ticking it on a later edit adds it once", e4.json?.nightCleaning === "added" && (await notes("Omar Later")).length === 1);
const e5 = await call("PATCH", { id: b.json.id, booking: bk("Omar Later", { checkIn: at("2027-05-12", "21:00"), checkOut: at("2027-05-13", "07:00") }), payments: [], nightCleaning: true });
check("…and not again on the next edit", e5.json?.nightCleaning === "already" && (await notes("Omar Later")).length === 1);

console.log(results.join("\n"));
