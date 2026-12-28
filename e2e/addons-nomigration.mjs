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
const mode = process.argv[2];
if (mode === "nocols") {
  const r = await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_pos", value: true });
  check("no migration: toggling POS asks to run it", r.status === 400 && r.json?.error === "Run db/migrations/20261221_pos_and_banquets.sql in Supabase first.", r.status + " " + r.json?.error);
  const r2 = await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_ical", value: true });
  check("no migration: other switches still work", r2.status === 200, String(r2.status));
  const s = await call(owner, "GET", "/api/account/settings");
  check("no migration: settings still load (POS off)", s.status === 200 && s.json.posEnabled === false && s.json.icalEnabled === true, JSON.stringify(s.json));
} else {
  // Tables missing but the switch on (column added by hand): routes explain instead of crashing.
  await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_pos", value: true });
  await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_banquet", value: true });
  for (const u of ["/api/pos", "/api/pos/menu", "/api/banquets"]) {
    const r = await call(owner, "GET", u);
    check("no tables: GET " + u + " explains", r.status === 400 && /Run db\/migrations\/20261221_pos_and_banquets.sql in the Supabase SQL editor first/.test(r.json?.error), r.status + " " + r.json?.error);
  }
}
console.log(out.join("\n"));
