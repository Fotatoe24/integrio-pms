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
if (process.argv[2] === "nocols") {
  const r = await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: true });
  check("no column: toggling Staffing asks for the migration", r.status === 400 && r.json?.error === "Run db/migrations/20261223_staffing.sql in Supabase first.", r.status + " " + r.json?.error);
} else {
  await call(admin, "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: true });
  const r = await call(owner, "GET", "/api/owner/staff/settings");
  check("no tables: setup explains the migration", r.status === 400 && /Run db\/migrations\/20261223_staffing.sql in the Supabase SQL editor first/.test(r.json?.error), r.status + " " + r.json?.error);
}
console.log(out.join("\n"));
