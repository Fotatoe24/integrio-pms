// Lists past Supabase's 1000-row page limit (mock run with MAXROWS=1000 MANY=1500).
import { SignJWT } from "jose";
const BASE = "http://localhost:3917", MOCK = "http://localhost:54321";
const results = [];
const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tok = (p) => new SignJWT(p).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
const owner = await tok({ id: "owner-1", name: "Louis Owner", email: "owner@example.com", role: "owner" });
const aud = await tok({ id: "u-aud", name: "Ben Auditor", email: "ben@example.com", role: "auditor" });
const get = async (url, cookie = owner) => {
  const r = await fetch(BASE + url, { headers: { cookie: `auth-token=${cookie}` } });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
};
const all = await (await fetch(`${MOCK}/__fixtures/Payment`)).json();
const paid = all.filter((p) => p.status === "PAID");
const revenue = paid.reduce((s, p) => s + (p.type === "REFUND" ? -1 : 1) * Number(p.amount), 0);
const uniq = (list) => new Set(list.map((p) => p.id)).size;
check("fixture has more than 1000 payments", all.length > 1000, String(all.length));
// The mock really caps a plain read.
const capped = await (await fetch(`${MOCK}/rest/v1/Payment?select=*`)).json();
check("mock caps a plain read at 1000", capped.length === 1000, String(capped.length));

const fin = await get("/api/dashboard/financials");
check("financials loads", fin.status === 200, JSON.stringify(fin.json)?.slice(0, 120));
check("financials lists every payment", fin.json?.payments?.length === all.length, `${fin.json?.payments?.length} of ${all.length}`);
check("…with no repeats", uniq(fin.json?.payments ?? []) === all.length);
check("…newest first", (fin.json?.payments ?? []).every((p, i, a) => i === 0 || a[i - 1].createdAt >= p.createdAt));

const rep = await get("/api/dashboard/reports");
check("reports counts every paid payment", rep.json?.payments?.length === paid.length, `${rep.json?.payments?.length} of ${paid.length}`);
const ov = await get("/api/dashboard/overview");
check("overview revenue includes every payment", ov.json?.revenue === revenue, `${ov.json?.revenue} vs ${revenue}`);
check("overview still counts bookings", typeof ov.json?.bookings === "number" && ov.json.bookings > 0, String(ov.json?.bookings));

const od = await get("/api/owner/data");
check("owner dashboard gets every payment", od.json?.payments?.length === all.length, `${od.json?.payments?.length}`);
check("owner dashboard keeps the booking on each payment", (od.json?.payments ?? []).every((p) => p.Booking?.guestName));
const ad = await get("/api/auditor/data", aud);
check("auditor gets every payment", ad.status === 200 && ad.json?.payments?.length === all.length, `${ad.status} ${ad.json?.payments?.length}`);

for (const q of ["bookings", "calendar", "guests"]) {
  const r = await get("/api/dashboard/" + q);
  check(`${q} still loads`, r.status === 200 && Array.isArray(r.json?.bookings) && r.json.bookings.length > 0, `${r.status}`);
}
console.log(results.join("\n"));
