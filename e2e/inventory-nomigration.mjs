import { SignJWT } from "jose";
const BASE = "http://localhost:3917";
const tok = async (p) => new SignJWT(p).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("integrio-dev-secret"));
const call = async (p, method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { cookie: "auth-token=" + (await tok(p)), "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const admin = { id: "admin-1", name: "Platform Admin", email: "a@x", role: "SUPER_ADMIN" };
const owner = { id: "owner-1", name: "Louis Owner", email: "o@x", role: "owner" };
const out = [];
const check = (n, ok, x = "") => out.push((ok ? "PASS  " : "FAIL  ") + n + (x ? "  — " + x : ""));
const hk = { id: "u-hk", name: "Rosa", email: "r@x", role: "housekeeping" };
const mode = process.argv[2];
if (mode === "nocols") {
  const r = await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_inventory", value: true });
  check("no column: toggling Inventory asks for the migration", r.status === 400 && r.json?.error === "Run db/migrations/20261222_inventory.sql in Supabase first.", r.status + " " + r.json?.error);
  const s = await call(owner, "GET", "/api/account/settings");
  check("no column: settings load with Inventory off", s.status === 200 && s.json.inventoryEnabled === false, JSON.stringify(s.json));
  const g = await call(owner, "GET", "/api/inventory");
  check("no column: API says it's off", g.status === 403, String(g.status));
} else {
  await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_inventory", value: true });
  const re = /Run db\/migrations\/20261222_inventory.sql in the Supabase SQL editor first/;
  for (const u of ["/api/inventory", "/api/inventory/items", "/api/inventory/movements", "/api/inventory/counts", "/api/inventory/unit?propertyId=p1"]) {
    const r = await call(owner, "GET", u);
    check("no tables: GET " + u + " explains", r.status === 400 && re.test(r.json?.error), r.status + " " + r.json?.error);
  }
  const m = await call(owner, "POST", "/api/inventory/movements", { lines: [{ type: "RECEIVE", itemId: "x", qty: 1 }] });
  check("no tables: POST movement explains", m.status === 400 && re.test(m.json?.error), m.status + " " + m.json?.error);
  const rf = await call(owner, "GET", "/api/owner/redflags");
  check("no tables: red flags still load", rf.status === 200, String(rf.status));
  const h = await call(hk, "GET", "/api/inventory/unit?propertyId=p1");
  check("no tables: unit panel explains", h.status === 400 && re.test(h.json?.error), h.status + " " + h.json?.error);
}
console.log(out.join("\n"));
