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
import fs from "node:fs";
import crypto from "node:crypto";
const bcrypt = (await import(new URL("../node_modules/bcryptjs/index.js", import.meta.url).href)).default;
const fx = async (t) => (await (await fetch("http://localhost:54321/__fixtures/" + t)).json());
const MAIL = process.env.MAIL_LOG_FILE;
const mails = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const mode = process.argv[2] || "";
const anon = await browser.newContext();
const anonApi = async (method, url, data) => { const r = await anon.request.fetch(BASE + url, { method, data, failOnStatusCode: false }); let json = null; try { json = await r.json(); } catch {} return { status: r.status(), json }; };
const body = { name: "New Person", email: "new@example.com", role: "booker" };

if (mode === "nomail") {
  const r = await api("owner", "POST", "/api/invite-employee", { ...body, email: "nomail@example.com" });
  check("email failure: 502 with resend offer", r.status === 502 && r.json?.canResend === true, r.status + " " + JSON.stringify(r.json));
  check("email failure: no password in the response", !/temp(orary)? password/i.test(JSON.stringify(r.json)), JSON.stringify(r.json));
  const u = (await fx("User")).find((x) => x.email === "nomail@example.com");
  check("email failure: person still saved as invited", u?.status === "invited" && !u.temp_password);
} else {
  // Who may call it
  check("no session → 401", (await anonApi("POST", "/api/invite-employee", body)).status === 401);
  for (const who of ["hk", "booker", "aud"]) {
    const r = await api(who, "POST", "/api/invite-employee", { ...body, role: "SUPER_ADMIN", ownerId: "owner-2" });
    check(`${who} → 403`, r.status === 403, String(r.status));
  }
  check("admin (not an owner) → 403", (await api("admin", "POST", "/api/invite-employee", body)).status === 403);
  // Roles an owner may not grant
  for (const role of ["SUPER_ADMIN", "super_admin", "ADMIN", "OWNER_ADMIN", "owner", "nonsense", ""]) {
    const r = await api("owner", "POST", "/api/invite-employee", { ...body, email: `r-${role || "blank"}@example.com`, role });
    check(`role ${role || "(blank)"} rejected`, r.status === 400, r.status + " " + r.json?.error);
  }
  check("no SUPER_ADMIN row created", !(await fx("User")).some((u) => /^r-/.test(u.email)));

  // A good invite, trying to plant it in another account
  const before = mails().length;
  const r = await api("owner", "POST", "/api/invite-employee", { name: `Juan <b>"x"</b>`, email: "  New.Person@Example.COM ", role: "housekeeping", ownerId: "owner-2", ownerName: "<script>evil</script>" });
  check("owner invite → 200", r.status === 200 && r.json?.ok, r.status + " " + JSON.stringify(r.json));
  check("response has no password", !JSON.stringify(r.json).toLowerCase().includes("password"));
  const u = (await fx("User")).find((x) => x.email === "new.person@example.com");
  check("email lowercased and trimmed", !!u, JSON.stringify((await fx("User")).map((x) => x.email)));
  check("owner_id from the session, not the body", u?.owner_id === "owner-1", u?.owner_id);
  check("role saved in the app's form", u?.role === "housekeeping", u?.role);
  check("no temp_password stored", !u?.temp_password);
  check("password is a bcrypt hash", /^\$2[aby]\$/.test(u?.password ?? ""));
  check("status invited, invited_at set", u?.status === "invited" && !!u?.invited_at);
  const mail = mails().slice(before)[0];
  check("one invite email sent to the address", mails().length === before + 1 && mail?.to === "new.person@example.com", JSON.stringify(mail?.to));
  check("email escapes the name", /Juan &lt;b&gt;&quot;x&quot;&lt;\/b&gt;/.test(mail?.html) && !/<b>"x"<\/b>/.test(mail?.html));
  check("email uses the real owner name", /Louis Owner/.test(mail?.html) && !/evil/.test(mail?.html + mail?.subject));
  check("email has no password", !/temporary password/i.test(mail?.html));
  const token = /token=([0-9a-f]{64})/.exec(mail?.html ?? "")?.[1];
  check("email has a one-time link", !!token && /invite=1/.test(mail.html));
  check("only the token's hash is stored", !!token && u.reset_token === crypto.createHash("sha256").update(token).digest("hex") && u.reset_token !== token);

  // Duplicates, case-insensitive
  const d = await api("owner", "POST", "/api/invite-employee", { ...body, email: "ANA@Example.com" });
  check("duplicate email (any case) → 409", d.status === 409, d.status + " " + d.json?.error);

  // Resend rules
  check("resend someone in another account → 404", (await api("owner", "POST", "/api/invite-employee", { resendId: "u-off" })).status === 404);
  check("resend an active member → 409", (await api("owner", "POST", "/api/invite-employee", { resendId: "u-booker" })).status === 409);
  const r2 = await api("owner", "POST", "/api/invite-employee", { resendId: u.id });
  const token2 = /token=([0-9a-f]{64})/.exec(mails().at(-1)?.html ?? "")?.[1];
  check("resend sends a new link", r2.status === 200 && token2 && token2 !== token);

  // Using the link
  check("old link no longer works", (await anonApi("POST", "/api/reset-password", { token, password: "Secret123!" })).status === 400);
  check("short password rejected", (await anonApi("POST", "/api/reset-password", { token: token2, password: "short" })).status === 400);
  const sp = await anonApi("POST", "/api/reset-password", { token: token2, password: "Secret123!" }); check("set password via link", sp.status === 200, sp.status + " " + JSON.stringify(sp.json) + " tok2=" + !!token2 + " stored=" + ((await fx("User")).find((x) => x.id === u.id)?.reset_token ?? "").slice(0, 8));
  const u2 = (await fx("User")).find((x) => x.id === u.id);
  check("account now active, token cleared", u2.status === "active" && !u2.reset_token && u2.mustChangePassword === false);
  check("new password works", await bcrypt.compare("Secret123!", u2.password));
  check("link can't be reused", (await anonApi("POST", "/api/reset-password", { token: token2, password: "Other123!" })).status === 400);
  const login = await anonApi("POST", "/api/auth/login", { email: "new.person@example.com", password: "Secret123!" });
  check("invitee can sign in", login.status === 200, String(login.status));

  // Forgot password
  const b3 = mails().length;
  await anonApi("POST", "/api/forgot-password", { email: "  ANA@example.COM " });
  const fm = mails()[b3];
  check("forgot: sends to the stored address", fm?.to === "ana@example.com", JSON.stringify(fm?.to));
  const ft = /token=([0-9a-f]{64})/.exec(fm?.html ?? "")?.[1];
  const ana = (await fx("User")).find((x) => x.id === "u-booker");
  check("forgot: token stored hashed", !!ft && ana.reset_token === crypto.createHash("sha256").update(ft).digest("hex"));
  check("forgot: unknown email still ok", (await anonApi("POST", "/api/forgot-password", { email: "nobody@example.com" })).status === 200 && mails().length === b3 + 1);
  // change-password rule
  const cp = await api("booker", "POST", "/api/auth/change-password", { currentPassword: "x", newPassword: "a".repeat(80) });
  check("change-password: over 72 chars rejected", cp.status === 400 && /72/.test(cp.json?.error), cp.json?.error);

  // UI: Resend invite button on the employees page
  const p = await C.owner.newPage();
  await api("owner", "POST", "/api/invite-employee", { name: "Pending Pat", email: "pat@example.com", role: "auditor" });
  await p.goto(BASE + "/owner/employees", { waitUntil: "networkidle" });
  await p.getByText("Pending Pat").waitFor({ timeout: 15000 }).catch(() => {});
  const row = p.locator("div", { hasText: "pat@example.com" }).filter({ has: p.getByRole("button", { name: "Resend invite" }) }).last();
  const n = mails().length;
  await row.getByRole("button", { name: "Resend invite" }).click().catch(() => {});
  await p.waitForTimeout(1200);
  check("UI: Resend invite sends an email", mails().length === n + 1, `${n} → ${mails().length}`);
  check("UI: says it was sent", /New invite sent to pat@example.com/.test(await p.locator("body").innerText()));
}
console.log(results.join("\n"));
await browser.close();
