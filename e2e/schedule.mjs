// Staffing step 3: the team schedule (/staff/schedule) and My schedule (/staff/me).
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
const ANA = "0b9c3a7e-1111-4a6b-9c1d-000000000001";
const SCH = "/api/staff/schedule";
const ME = "/api/staff/my-schedule";
const post = (who, json) => api(who, "POST", SCH, json);

const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
const THIS_MON = addDays(today, -dow);
const MON = addDays(THIS_MON, 7); // next week: everything below lands in the future
const TUE = addDays(MON, 1);
const SUN = addDays(MON, 6);

/* ── 1. Off until Staffing is on ── */
{
  const r = await api("owner", "GET", SCH);
  check("schedule is off while Staffing is off", r.status === 403, String(r.status));
  const m = await api("booker", "GET", ME);
  check("my schedule is off too", m.status === 403, String(m.status));
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: true });
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-2", action: "set_staffing", value: true });
}

/* ── 2. The empty week ── */
let emp = {};
{
  const r = await api("owner", "GET", `${SCH}?from=${MON}`);
  check("owner GET ok", r.status === 200, `${r.status} ${r.text.slice(0, 200)}`);
  check("owner can manage", r.json?.canManage === true);
  check("week runs Monday to Sunday", r.json?.from === MON && r.json?.to === SUN, `${r.json?.from} ${r.json?.to}`);
  check("three people", r.json?.employees?.length === 3, JSON.stringify(r.json?.employees?.map((e) => e.name)));
  check("no shifts yet", r.json?.shifts?.length === 0);
  check("owner sees templates, limits and cost", Array.isArray(r.json?.templates) && r.json?.limits?.dailyHourCap === 12 && r.json?.cost?.total === 0);
  for (const e of r.json?.employees ?? []) emp[e.name.split(" ")[0]] = e.id;
  check("Ana is the booker's employee row", emp.Ana === ANA);
  const long = await api("owner", "GET", `${SCH}?from=${MON}&days=400`);
  check("a long window is capped at six weeks", long.json?.to === addDays(MON, 41), long.json?.to);
  const other = await api("owner2", "GET", `${SCH}?from=${MON}`);
  check("other account doesn't see owner-1's people", !(other.json?.employees ?? []).some((e) => e.id === ANA || e.id === emp.Rosa));
}

/* ── 3. Adding shifts ── */
let s1, s2, s3, s4;
{
  const a = await post("owner", { action: "create", employeeId: ANA, date: MON, text: "9-5", breakMinutes: 60, position: "Front desk" });
  s1 = a.json?.shift;
  check("create from typed times", a.status === 201 && s1?.start === "09:00" && s1?.end === "17:00" && s1?.status === "DRAFT", `${a.status} ${a.text.slice(0, 200)}`);
  check("stored in Manila time", s1?.startsAt && Date.parse(s1.startsAt) === Date.parse(`${MON}T09:00:00+08:00`), s1?.startsAt);
  check("no pay override in the shift", a.json && !/pay_override|payOverride/.test(a.text));
  const night = await post("owner", { action: "create", employeeId: emp.Rosa, date: MON, text: "10pm-6am" });
  s2 = night.json?.shift;
  check("overnight shift ends the next day", night.status === 201 && Date.parse(s2.endsAt) === Date.parse(`${TUE}T06:00:00+08:00`), s2?.endsAt);
  const over = await post("owner", { action: "create", employeeId: ANA, date: MON, start: "16:00", end: "20:00" });
  s3 = over.json?.shift;
  check("an overlapping shift is still allowed", over.status === 201);
  const sun = await post("owner", { action: "create", employeeId: ANA, date: SUN, text: "8-12" });
  s4 = sun.json?.shift;
  const open = await post("owner", { action: "create", employeeId: null, date: TUE, text: "1pm-5pm", position: "Cleaning" });
  check("open shift (no one)", open.status === 201 && open.json?.shift?.employeeId === null);

  const bad = [
    [{ text: "banana" }, "unreadable times"],
    [{ text: "9-5", breakMinutes: 600 }, "break too long"],
    [{ text: "9-10", breakMinutes: 60 }, "break as long as the shift"],
    [{ text: "9-5", date: "2027-13-40" }, "bad date"],
    [{ text: "9-5", employeeId: "0b9c3a7e-2222-4a6b-9c1d-000000000002" }, "someone from another account"],
    [{ text: "9-5", propertyId: "not-a-unit" }, "a unit from nowhere"],
  ];
  for (const [b, why] of bad) {
    const r = await post("owner", { action: "create", employeeId: ANA, date: MON, ...b });
    check(`rejects ${why}`, (r.status === 400 || r.status === 404) && typeof r.json?.error === "string", `${r.status} ${r.text.slice(0, 120)}`);
  }
  const shifts = await fx("Shift");
  check("five shifts stored", shifts.filter((x) => x.owner_id === "owner-1").length === 5, String(shifts.length));
}

/* ── 4. Warnings, hours and cost ── */
{
  const r = await api("owner", "GET", `${SCH}?from=${MON}`);
  const w = r.json?.warnings ?? {};
  check("overlap warned on both shifts", (w[s1.id] ?? []).some((x) => /Overlaps/.test(x)) && (w[s3.id] ?? []).some((x) => /Overlaps/.test(x)), JSON.stringify(w));
  check("rest-day warning on Sunday", (w[s4.id] ?? []).some((x) => /Sunday is a rest day/.test(x)), JSON.stringify(w[s4?.id]));
  check("Rosa's night shift has no warning", !w[s2.id]);
  check("Ana's hours: 7 + 4 + 4", r.json?.hours?.[ANA] === 15, JSON.stringify(r.json?.hours));
  check("Rosa's hours: 8", r.json?.hours?.[emp.Rosa] === 8);
  check("cost by person present for the owner", r.json?.cost && typeof r.json.cost.byEmployee[ANA] === "number");
}

/* ── 5. Who sees what ── */
{
  const b = await api("booker", "GET", `${SCH}?from=${MON}`);
  check("booker can read the team schedule", b.status === 200 && b.json?.canManage === false);
  check("booker doesn't see drafts", b.json?.shifts?.length === 0, String(b.json?.shifts?.length));
  check("booker gets no cost, limits, warnings or rest days", b.json && !("cost" in b.json) && !("warnings" in b.json) && !("limits" in b.json) && !b.json.employees.some((e) => "restDays" in e));
  check("no pay fields for the booker", !/base_rate|baseRate|pay_type|payType|pay_override|kiosk/.test(b.text));
  const cant = await post("booker", { action: "create", employeeId: ANA, date: MON, text: "9-5" });
  check("booker can't add shifts", cant.status === 403);
  const cantP = await api("booker", "PATCH", SCH, { id: s1.id, text: "8-4" });
  const cantD = await api("booker", "DELETE", `${SCH}?id=${s1.id}`);
  check("booker can't edit or delete", cantP.status === 403 && cantD.status === 403);
  const x = await api("owner2", "PATCH", SCH, { id: s1.id, text: "8-4" });
  const xd = await api("owner2", "DELETE", `${SCH}?id=${s1.id}`);
  check("another account can't touch the shift", x.status === 404 && xd.status === 404, `${x.status} ${xd.status}`);
  const xs = await api("owner2", "GET", `${SCH}?from=${MON}`);
  check("another account sees none of the shifts", xs.json?.shifts?.length === 0);
}

/* ── 6. Publish, accept, change ── */
{
  const me0 = await api("booker", "GET", ME);
  check("my schedule empty before publishing", me0.status === 200 && me0.json?.shifts?.length === 0 && me0.json?.employee?.id === ANA, me0.text.slice(0, 200));
  const p = await post("owner", { action: "publish", from: MON, to: SUN });
  check("publish the week", p.status === 200 && p.json?.published === 5, p.text);
  const again = await post("owner", { action: "publish", from: MON, to: SUN });
  check("publishing again does nothing", again.json?.published === 0);
  const b = await api("booker", "GET", `${SCH}?from=${MON}`);
  check("booker sees the published week", b.json?.shifts?.length === 5);
  const me = await api("booker", "GET", ME);
  const mine = me.json?.shifts ?? [];
  check("my schedule shows only my shifts", mine.length === 3 && mine.every((s) => !("employeeId" in s) || s.employeeId === ANA), JSON.stringify(mine.map((s) => s.date)));
  check("acceptance off by default", me.json?.requireAcceptance === false);
  const no = await api("booker", "POST", ME, { action: "accept", id: s1.id });
  check("accept refused while acceptance is off", no.status === 400, `${no.status} ${no.text.slice(0, 120)}`);
  await api("owner", "PATCH", "/api/owner/staff/settings", { kind: "settings", requireShiftAcceptance: true });
  const me2 = await api("booker", "GET", ME);
  check("acceptance on shows up", me2.json?.requireAcceptance === true);
  const ok = await api("booker", "POST", ME, { action: "accept", id: s1.id });
  check("booker accepts their shift", ok.status === 200 && (await fx("Shift")).find((x) => x.id === s1.id)?.accepted_at, `${ok.status} ${ok.text.slice(0, 120)}`);
  const twice = await api("booker", "POST", ME, { action: "accept", id: s1.id });
  check("accepting twice is refused", twice.status === 400 || twice.status === 404 || twice.status === 409, String(twice.status));
  const notMine = await api("booker", "POST", ME, { action: "accept", id: s2.id });
  check("can't accept someone else's shift", notMine.status === 404, String(notMine.status));
  const note = await api("owner", "PATCH", SCH, { id: s1.id, notes: "Bring keys" });
  check("a note change keeps the acceptance", note.status === 200 && note.json?.shift?.acceptedAt, note.text.slice(0, 160));
  const move = await api("owner", "PATCH", SCH, { id: s1.id, text: "10-6" });
  check("a time change needs accepting again", move.status === 200 && move.json?.shift?.start === "10:00" && move.json?.shift?.acceptedAt === null && move.json?.shift?.status === "PUBLISHED", move.text.slice(0, 200));
}

/* ── 7. Cancel, delete, restore ── */
{
  const c = await api("owner", "DELETE", `${SCH}?id=${s3.id}`);
  check("deleting a published shift cancels it", c.status === 200 && c.json?.cancelled === true && (await fx("Shift")).find((x) => x.id === s3.id)?.status === "CANCELLED");
  const me = await api("booker", "GET", ME);
  check("the person sees it cancelled", me.json?.shifts?.some((s) => s.id === s3.id && s.status === "CANCELLED"));
  const edit = await api("owner", "PATCH", SCH, { id: s3.id, text: "1-2" });
  check("a cancelled shift can't be edited", edit.status === 400);
  const back = await api("owner", "PATCH", SCH, { id: s3.id, status: "DRAFT" });
  check("restore a cancelled shift as a draft", back.status === 200 && back.json?.shift?.status === "DRAFT", back.text.slice(0, 160));
  const d = await api("owner", "DELETE", `${SCH}?id=${s3.id}`);
  check("deleting a draft removes it", d.json?.deleted === true && !(await fx("Shift")).some((x) => x.id === s3.id));
  const gone = await api("owner", "DELETE", `${SCH}?id=${s3.id}`);
  check("deleting it again is 404", gone.status === 404);
}

/* ── 8. Copy a week, templates ── */
{
  const next = addDays(MON, 7);
  const cp = await post("owner", { action: "copy_week", from: MON, to: next });
  check("copy the week forward", cp.status === 200 && cp.json?.copied === 4, cp.text);
  const r = await api("owner", "GET", `${SCH}?from=${next}`);
  check("copies are drafts on the same weekdays", r.json?.shifts?.length === 4 && r.json.shifts.every((s) => s.status === "DRAFT") && r.json.shifts.some((s) => s.date === next && s.start === "10:00"));
  const cp2 = await post("owner", { action: "copy_week", from: MON, to: next });
  check("copying again adds nothing", cp2.json?.copied === 0);
  const same = await post("owner", { action: "copy_week", from: MON, to: MON });
  check("copying onto the same week is refused", same.status === 400);

  const t = await post("owner", { action: "template_save", name: "Morning", text: "6-2", breakMinutes: 30, position: "Front desk" });
  check("save a template", t.status === 200 || t.status === 201, `${t.status} ${t.text.slice(0, 160)}`);
  const tid = t.json?.id ?? t.json?.template?.id;
  const bt = await post("owner", { action: "template_save", name: "", text: "6-2" });
  check("a template needs a name", bt.status === 400);
  const fromT = await post("owner", { action: "create", employeeId: emp.Ben, date: TUE, templateId: tid });
  check("a shift from a template takes its times", fromT.status === 201 && fromT.json?.shift?.start === "06:00" && fromT.json?.shift?.end === "14:00" && fromT.json?.shift?.breakMinutes === 30 && fromT.json?.shift?.position === "Front desk", fromT.text.slice(0, 200));
  const xt = await post("owner2", { action: "create", employeeId: null, date: TUE, templateId: tid });
  check("another account can't use the template", xt.status === 404);
  const del = await post("owner", { action: "template_delete", id: tid });
  check("delete the template", del.status === 200);
}

/* ── 9. A scheduler who isn't the owner ── */
{
  await api("owner", "PATCH", "/api/owner/staff/settings", { kind: "employee", id: ANA, canSchedule: true });
  const b = await api("booker", "GET", `${SCH}?from=${MON}`);
  check("a scheduler can manage", b.json?.canManage === true && "warnings" in b.json);
  check("a scheduler still sees no pay", !("cost" in b.json) && !/base_rate|baseRate|pay_override/.test(b.text));
  const add = await post("booker", { action: "create", employeeId: emp.Rosa, date: TUE, text: "9-1" });
  check("a scheduler can add shifts", add.status === 201);
  await api("owner", "PATCH", "/api/owner/staff/settings", { kind: "employee", id: ANA, canSchedule: false });
  const back = await post("booker", { action: "create", employeeId: emp.Rosa, date: TUE, text: "2-4" });
  check("taking the permission away works at once", back.status === 403);
}

/* ── 10. UI: the owner's week ── */
{
  const p = await C.owner.newPage();
  await p.goto(BASE + "/staff/schedule", { waitUntil: "networkidle" });
  check("owner nav has Schedule", (await navLabels(p)).includes("Schedule"));
  check("page title", (await p.title()).startsWith("Schedule"));
  await p.getByRole("button", { name: "Next week" }).click();
  await p.getByRole("table").waitFor({ timeout: 8000 });
  const label = (await p.locator("main h2").first().innerText()).trim();
  check("week heading reads like Jan 4 – 10, 2027", /^[A-Z][a-z]{2} \d{1,2}(, \d{4})? – ([A-Z][a-z]{2} )?\d{1,2}, \d{4}$/.test(label), label);
  const body = await p.locator("main").innerText();
  check("grid shows people and the open row", /Ana Booker/.test(body) && /Rosa/.test(body) && /Open shifts/.test(body));
  check("a warning shows on the Sunday shift", (await p.getByRole("button", { name: /warning: .*rest day/ }).count()) === 1);
  check("estimated pay stat for the owner", /Estimated pay/i.test(body));
  await p.screenshot({ path: "schedule-owner.png", fullPage: true });

  // Add a shift by typing it.
  await p.getByRole("button", { name: /^Add a shift for Ben .* on Wednesday/ }).click();
  const dlg = p.getByRole("dialog");
  await dlg.waitFor();
  await dlg.getByLabel("Times").fill("9am-6pm");
  check("typed times read back", /9(:00)?\s?AM to 6(:00)?\s?PM/i.test(await dlg.innerText()), (await dlg.innerText()).slice(0, 300));
  await dlg.getByLabel("Unpaid break (minutes)").fill("60");
  await dlg.getByRole("button", { name: "Add shift" }).click();
  await dlg.waitFor({ state: "detached" });
  await p.waitForTimeout(600);
  check("the new shift is on the grid as a draft", (await p.getByRole("button", { name: /^9.*6.*draft/i }).count()) >= 1);
  const benShift = (await fx("Shift")).find((x) => x.employeeId === emp.Ben && x.shift_date === addDays(MON, 2));
  check("saved for Ben on Wednesday", benShift?.break_minutes === 60 && benShift?.status === "DRAFT");

  // A bad time keeps the dialog open.
  await p.getByRole("button", { name: /^Add a shift for Ben .* on Thursday/ }).click();
  await dlg.getByLabel("Times").fill("nonsense");
  check("Add shift disabled for unreadable times", await dlg.getByRole("button", { name: "Add shift" }).isDisabled());
  await p.keyboard.press("Escape");
  await dlg.waitFor({ state: "detached" });

  // Publish the drafts.
  const pub = p.getByRole("button", { name: /^Publish \d+/ });
  await pub.click();
  await p.getByRole("alertdialog").or(p.getByRole("dialog")).getByRole("button", { name: "Publish" }).click();
  await p.waitForTimeout(900);
  check("publish clears the drafts", (await p.getByRole("button", { name: "All published" }).count()) === 1);
  check("publish toast", /Published \d+ shifts?/.test(await p.locator("body").innerText()));

  // Cancel a published shift from its dialog.
  await p.getByRole("button", { name: /^9.*6/ }).first().click();
  await dlg.waitFor();
  await dlg.getByRole("button", { name: "Cancel shift" }).click();
  await p.getByRole("alertdialog").or(p.getByRole("dialog").last()).getByRole("button", { name: "Cancel shift" }).last().click();
  await p.waitForTimeout(900);
  check("cancelled from the dialog", (await fx("Shift")).find((x) => x.id === benShift?.id)?.status === "CANCELLED");

  // Templates dialog.
  await p.getByRole("button", { name: "Templates" }).click();
  await dlg.waitFor();
  await dlg.getByLabel("Name").fill("Evening");
  await dlg.getByLabel("Times").fill("2pm-10pm");
  await dlg.getByRole("button", { name: "Add template" }).click();
  await p.waitForTimeout(700);
  check("template listed", /Evening/.test(await dlg.innerText()));
  await dlg.getByRole("button", { name: "Done" }).click();

  await p.getByRole("button", { name: "Previous week" }).click();
  await p.getByRole("button", { name: "Previous week" }).click();
  await p.waitForTimeout(700);
  check("previous weeks load", /No one|Open shifts/.test(await p.locator("main").innerText()));
  check("no horizontal overflow at 1440", (await overflow(p)) <= 0);
  await p.close();

  // Phone: the week as a list.
  const ph = await (await ctxFor(U.owner, { width: 390, height: 844 })).newPage();
  await ph.goto(BASE + "/staff/schedule", { waitUntil: "networkidle" });
  await ph.getByRole("button", { name: "Next week" }).click();
  await ph.waitForTimeout(900);
  check("phone shows days, not the table", (await ph.getByRole("table").isVisible()) === false && /Mon, /.test(await ph.locator("main").innerText()));
  check("phone has no sideways scroll", (await overflow(ph)) <= 0, String(await overflow(ph)));
  await ph.screenshot({ path: "schedule-phone.png", fullPage: true });
  await ph.close();
}

/* ── 11. UI: My schedule ── */
{
  const p = await C.booker.newPage();
  await p.goto(BASE + "/staff/me", { waitUntil: "networkidle" });
  await p.getByText(/^next shift$/i).waitFor({ timeout: 8000 });
  check("page title", (await p.title()).startsWith("My schedule"));
  const nav = await navLabels(p);
  check("booker nav has My schedule and Team schedule", nav.includes("My schedule") && nav.includes("Team schedule"), nav.join("|"));
  const body = await p.locator("main").innerText();
  check("shows next week", /Next week/i.test(body), body.slice(0, 300));
  check("next shift stat", /Next shift/i.test(body) && /Mon, \w+ \d+/.test(body));
  const accept = p.getByRole("button", { name: "Accept" });
  check("an Accept button for the moved shift", (await accept.count()) >= 1);
  await accept.first().click();
  await p.waitForTimeout(800);
  check("accepted from the page", /Shift accepted/.test(await p.locator("body").innerText()) && (await fx("Shift")).find((x) => x.id === s1.id)?.accepted_at);
  check("the Sunday shift still waits", (await p.getByRole("button", { name: "Accept" }).count()) === 1);
  await p.screenshot({ path: "schedule-me.png", fullPage: true });
  const t = await C.booker.newPage();
  await t.goto(BASE + "/staff/schedule", { waitUntil: "networkidle" });
  check("team schedule is read-only for the booker", (await t.getByRole("button", { name: /^Publish/ }).count()) === 0 && (await t.getByRole("button", { name: /^Add a shift/ }).count()) === 0);
  await t.close();
  await p.close();

  for (const who of ["hk", "aud"]) {
    const q = await C[who].newPage();
    await q.goto(BASE + "/staff/me", { waitUntil: "networkidle" });
    check(`${who} nav has My schedule`, (await navLabels(q)).includes("My schedule"));
    check(`${who} page loads`, /My schedule/.test(await q.locator("main").innerText()));
    await q.close();
  }
  const ph = await (await ctxFor(U.booker, { width: 390, height: 844 })).newPage();
  await ph.goto(BASE + "/staff/me", { waitUntil: "networkidle" });
  check("my schedule fits a phone", (await overflow(ph)) <= 0);
  await ph.close();
}

/* ── 12. Staffing off hides it again ── */
{
  await api("admin", "PATCH", "/api/admin/accounts", { id: "owner-1", action: "set_staffing", value: false });
  const p = await C.hk.newPage();
  await p.goto(BASE + "/housekeeping", { waitUntil: "networkidle" });
  check("menu items gone when Staffing is off", !(await navLabels(p)).includes("My schedule"));
  await p.close();
  const r = await api("owner", "GET", SCH);
  check("API off again", r.status === 403);
}

await browser.close();
console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\nschedule: ${results.length - fail} pass, ${fail} fail`);
