// Minimal stand-in for Supabase's REST API so the app can render with
// sample data. Ignores filters: every query on a table gets its fixtures.
import http from "http";

const today = new Date();
const day = (n, h = 14) => {
  const d = new Date(today);
  d.setDate(d.getDate() + n);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};
const OWNER = "owner-1";
const props = [
  { id: "p1", name: "Seaview Loft", address: "12 Shore Rd, Batangas", description: "2BR loft with balcony", owner_id: OWNER, airbnbIcalUrl: "https://www.airbnb.com/calendar/ical/123.ics", ourIcalToken: "tok1", autoSyncEnabled: true, lastSyncedAt: day(-1), lastSyncStatus: "success", createdAt: day(-90) },
  { id: "p2", name: "Garden Studio", address: "8 Mabini St, Tagaytay", description: null, owner_id: OWNER, airbnbIcalUrl: null, ourIcalToken: "tok2", autoSyncEnabled: false, lastSyncedAt: null, lastSyncStatus: null, createdAt: day(-60) },
  { id: "p3", name: "City Suite 21F", address: "BGC, Taguig", description: "High-floor suite", owner_id: OWNER, airbnbIcalUrl: "https://www.airbnb.com/calendar/ical/456.ics", ourIcalToken: "tok3", autoSyncEnabled: true, lastSyncedAt: day(-3), lastSyncStatus: "error", createdAt: day(-30) },
];
const pay = (id, bookingId, type, amount, status) => ({ id, bookingId, type, amount, status, method: "GCash", receivedBy: "Ana", paidAt: status === "PAID" ? day(-2) : null, notes: null, createdAt: day(-3) });
const guests = [
  ["Maria Santos", "CONFIRMED", 0, 2, "p1", 3200, "Airbnb"],
  ["John Reyes", "CHECKED_IN", -1, 1, "p2", 2500, "Direct"],
  ["Liza Cruz", "PENDING", 3, 2, "p3", 5400, "Facebook"],
  ["Paolo Garcia", "CHECKED_OUT", -6, 2, "p1", 6400, "Airbnb"],
  ["Ana Lim", "CANCELLED", 5, 1, "p2", 2500, "Direct"],
  ["Mark Tan", "CONFIRMED", 8, 3, "p3", 8100, "Booking.com"],
  ["Grace Uy", "CONFIRMED", 1, 1, "p1", 3200, "Direct"],
];
const ST=["CONFIRMED","CHECKED_OUT","PENDING"];
for (let i = 0; i < 20; i++) guests.push(["Guest " + (i + 1) + " Sample", ST[i % 3], -40 + i * 3, 2, "p" + ((i % 3) + 1), 3000 + i * 100, "Airbnb"]);
if (process.env.CAL) {
  // Same-day and night stays for the calendar test.
  guests.push(["Daisy Day", "CONFIRMED", 2, 0, "p2", 1499, "Facebook", "Day (Short) 8AM-8PM", 8, 20]);
  guests.push(["Nico Night", "CONFIRMED", 2, 1, "p2", 1199, "TikTok", "Night (Short) 9PM-7AM", 21, 7]);
  guests.push(["Walk In Wally", "CHECKED_IN", 0, 0, "p3", 1499, "Walk-in", "Day (Short) 8AM-8PM", 8, 20]);
}
const bookings = guests.map(([guestName, status, start, len, propertyId, totalFee, source, st, inH = 14, outH = 11], i) => ({
  id: "b" + i, externalUid: null, propertyId, guestName, guestEmail: guestName.split(" ")[0].toLowerCase() + "@mail.com", contactNo: "0917 555 01" + i,
  guestCount: 2 + (i % 3), checkIn: day(start, inH), checkOut: day(start + len, outH), checkInTime: "2:00 PM", checkOutTime: "11:00 AM",
  stayType: st ?? ["Day (Long) 2PM-11AM", "overnight", "Custom"][i % 3], status, totalFee, source, platform: source, bookedBy: ["Ana Booker", "ana booker ", "Louis Owner", "Jessa Reyes", "", "u-booker"][i % 6], notes: null, createdAt: day(-10 + i),
  Property: { name: props.find((p) => p.id === propertyId).name },
  Payment: [pay("pd" + i, "b" + i, "DOWNPAYMENT", totalFee / 2, "PAID"), pay("pb" + i, "b" + i, "BALANCE", totalFee / 2, i % 2 ? "PAID" : "PENDING")],
}));
const payments = bookings.flatMap((b) => b.Payment.map((p) => ({ ...p, Booking: { guestName: b.guestName, checkIn: b.checkIn, checkOut: b.checkOut, propertyId: b.propertyId, Property: b.Property } })));
// MANY=n: n extra ₱1 paid payments on b0, to go past the 1000-row page limit.
if (process.env.MANY) for (let i = 0; i < Number(process.env.MANY); i++) {
  const b = bookings[0];
  payments.push({ ...pay("px" + String(i).padStart(5, "0"), b.id, "ADDITIONAL", 1, "PAID"), createdAt: day(-3 - (i % 50)), Booking: { guestName: b.guestName, checkIn: b.checkIn, checkOut: b.checkOut, propertyId: b.propertyId, Property: b.Property } });
}

const users = [
  { id: OWNER, name: "Louis Owner", email: "owner@example.com", role: "owner", status: "active", owner_id: null, createdAt: day(-120), ical_enabled: true, commission_rate: 150 },
  { id: "u-booker", name: "Ana Booker", email: "ana@example.com", role: "booker", status: "active", owner_id: OWNER, createdAt: day(-80), invited_at: day(-80) },
  { id: "u-hk", name: "Rosa Housekeeper", email: "rosa@example.com", role: "housekeeping", status: "active", owner_id: OWNER, createdAt: day(-70), invited_at: day(-70) },
  { id: "u-aud", name: "Ben Auditor", email: "ben@example.com", role: "auditor", status: "invited", owner_id: OWNER, createdAt: day(-5), invited_at: day(-5), temp_password: "x" },
  { id: "owner-2", name: "Carla Owner", email: "carla@example.com", role: "owner", status: "active", owner_id: null, createdAt: day(-40), ical_enabled: false, commission_rate: 100 },
  { id: "u-off", name: "Off Booker", email: "off@example.com", role: "booker", status: "active", owner_id: "owner-2", createdAt: day(-10) },
  { id: "admin-1", name: "Platform Admin", email: "admin@example.com", role: "SUPER_ADMIN", status: "active", owner_id: null, createdAt: day(-200) },
];

const fixtures = {
  AuthAttempt: process.env.NOTABLES ? undefined : [],
  Property: props,
  Booking: bookings,
  Payment: payments,
  User: users,
  Receiver: [{ id: "r1", name: "Ana", owner_id: OWNER, createdAt: day(-50) }, { id: "r2", name: "Louis", owner_id: OWNER, createdAt: day(-50) }],
  ExpenseNote: [
    { id: "e1", content: "Aircon cleaning — Seaview Loft", category: "maintenance", amount: 1500, createdAt: day(-2), created_by: OWNER, owner_id: OWNER },
    { id: "e2", content: "Toiletries restock", category: "supplies", amount: 820, createdAt: day(-4), created_by: "u-hk", owner_id: OWNER },
  ],
  IcalFetchLog: [{ propertyId: "p1", fetchedAt: day(0, 9), userAgent: "Airbnb" }],
  HousekeepingLog: [{ id: "h1", user_id: "u-hk", owner_id: OWNER, log_date: day(0).slice(0, 10), is_late: false, login_time: day(0, 8) }],
  UnitCleaningStatus: [{ propertyId: "p1", owner_id: OWNER, status: "clean", last_cleaned_at: day(-1) }],
  Checklist: [{ id: "c1", owner_id: OWNER, title: "Turnover checklist", is_active: true, createdAt: day(-20), ChecklistItem: [{ id: "ci1", label: "Change linens", sort_order: 0 }, { id: "ci2", label: "Restock toiletries", sort_order: 1 }] }],
  Bill: [{ id: "bill1", propertyId: "p1", owner_id: OWNER, key: "electricity", month: day(0).slice(0, 8) + "01", amountDue: 4200, amountPaid: 0, paid: false, createdAt: day(-5), Property: { name: "Seaview Loft" } }],
  CommissionPayout: [],
  AdminAuditLog: [{ id: "a1", createdAt: day(-1), admin_name: "Platform Admin", action: "ical_off", target_name: "Carla Owner" }],
};

// ── Add-on tables (POS / Banquets): strict PostgREST-like behaviour ──
import crypto from "crypto";
const INV = ["InventoryItem", "InventoryLocation", "InventoryStock", "InventoryPar", "InventoryMovement", "InventoryCount", "InventoryCountLine"];
const STAFF = ["StaffSettings", "ShiftTemplate", "Shift", "ShiftRequest", "Availability", "TimeEntry", "BreakEntry", "KioskDevice", "KioskAttempt", "LeaveType", "LeaveAllowance", "LeaveRequest", "PayRule", "Holiday", "PayPeriod", "PayLine", "StaffNotification"];
const ADDON = ["MenuItem", "PosOrder", "PosOrderItem", "BanquetVenue", "BanquetEvent", "BanquetPayment", ...INV, ...STAFF, "Employee"];
// Employee exists before any migration: one row made elsewhere without owner_id, one in owner-2.
fixtures.Employee = [
  { id: "0b9c3a7e-1111-4a6b-9c1d-000000000001", name: "Ana Booker", role: "booker", userId: "u-booker", owner_id: null },
  { id: "0b9c3a7e-2222-4a6b-9c1d-000000000002", name: "Off Booker", role: "booker", userId: "u-off", owner_id: "owner-2" },
];
// Columns added by the migration get their defaults on existing rows too.
fixtures.Employee = fixtures.Employee.map((e) => ({ pay_type: "HOURLY", base_rate: 0, kiosk_pin_hash: null, can_schedule: false, can_approve_timesheets: false, can_approve_leave: false, color: null, is_active: true, rest_days: [0], ...e }));
const UNIQUE = { StaffSettings: [["owner_id"]], LeaveType: [["owner_id", "name"]], Holiday: [["owner_id", "date"]], PayLine: [["periodId", "employeeId"]] };
if (!process.env.NOTABLES) for (const t of ADDON) fixtures[t] = fixtures[t] ?? [];
const DEFAULTS = {
  MenuItem: { category: "Others", is_available: true },
  PosOrder: { order_type: "DINE_IN", status: "OPEN", subtotal: 0, discount: 0, total: 0 },
  BanquetVenue: { is_active: true },
  BanquetEvent: { status: "INQUIRY", total_fee: 0 },
  BanquetPayment: { kind: "PAYMENT" },
  InventoryItem: { category: "General", uom: "pcs", sku: null, cost_per_unit: 0, reorder_level: 0, is_active: true, notes: null },
  InventoryLocation: { is_active: true },
  InventoryStock: { qty: 0 },
  InventoryCount: { status: "DRAFT", notes: null, submitted_at: null, applied_at: null, applied_by: null },
  InventoryCountLine: { counted_qty: null, applied_delta: null },
  Employee: { pay_type: "HOURLY", base_rate: 0, kiosk_pin_hash: null, can_schedule: false, can_approve_timesheets: false, can_approve_leave: false, color: null, is_active: true, rest_days: [0], role: null, userId: null },
  StaffSettings: { require_shift_acceptance: false, allow_self_timesheets: false, allow_auto_swaps: false, auto_clockout_time: null, late_grace_minutes: 5, geofence: null, ip_allowlist: [], kiosk_photo: false, leave_visibility: "OWN", pay_period: "SEMI_MONTHLY", ot_daily_hours: 8, daily_hour_cap: 12, weekly_hour_cap: 48, min_rest_hours: 8, monthly_divisor_days: 261 },
  LeaveType: { paid: true, counts_against_allowance: true, color: null, is_active: true },
  PayRule: { config: {}, mode: "MULTIPLIER", priority: 0, is_active: true },
  TimeEntry: { shiftId: null, clock_out: null, break_minutes: 0, source: "WEB", clock_in_lat: null, clock_in_lng: null, clock_out_lat: null, clock_out_lng: null, clock_in_ip: null, photo_url: null, is_late: false, status: "OPEN", approved_by: null, approved_at: null, edited_by: null, edit_reason: null, auto_closed: false },
  BreakEntry: { ended_at: null, paid: false },
  KioskDevice: { last_seen_at: null, revoked_at: null },
  StaffNotification: { employeeId: null, payload: {}, channel: "IN_APP", status: "QUEUED", sent_at: null, read_at: null, error: null },
};
const NO_ID = ["InventoryStock", "InventoryPar"];
const UUID_COLS = ["id", "venue_id", "event_id", "order_id", "menu_item_id", "item_id", "count_id"];
// PostgREST or=(a.eq.x,and(b.eq.y,c.eq.z))
function splitTop(s) { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur); cur = ""; } else cur += ch; } if (cur) out.push(cur); return out; }
function condOk(r, c) {
  const m = /^(and|or)\((.*)\)$/.exec(c);
  if (m) { const parts = splitTop(m[2]); return m[1] === "and" ? parts.every((p) => condOk(r, p)) : parts.some((p) => condOk(r, p)); }
  const i = c.indexOf("."); const col = c.slice(0, i);
  return applyFilters([r], [[col, c.slice(i + 1)]], true).length === 1;
}
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function cmp(a, b) {
  if (a == null || b == null) return a == null ? (b == null ? 0 : -1) : 1;
  const na = Number(a), nb = Number(b);
  if (typeof a === "number" || (!isNaN(na) && !isNaN(nb) && String(a).trim() !== "" && !/-/.test(String(a)))) return na - nb;
  const sa = String(a), sb = String(b);
  if ((sa.includes("T") || sb.includes("T")) && /^\d{4}-\d{2}-\d{2}/.test(sa) && /^\d{4}-\d{2}-\d{2}/.test(sb)) {
    return new Date(sa).getTime() - new Date(sb).getTime();
  }
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
// PostgREST ilike: % and _ wildcards, backslash escapes, case-insensitive.
function ilikeOk(x, pat) {
  if (x == null) return false;
  let re = "";
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === "\\" && i + 1 < pat.length) { re += pat[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); continue; }
    re += ch === "%" ? ".*" : ch === "_" ? "." : ch === "*" ? ".*" : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + "$", "i").test(String(x));
}
function applyFilters(rows, params, strict) {
  for (const [col, raw] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(col) || col.includes(".")) continue;
    if (col === "or") { if (strict) rows = rows.filter((r) => condOk(r, `or${raw}`)); continue; }
    const il = /^ilike\.(.*)$/.exec(raw);
    if (il) { rows = rows.filter((r) => (!strict && !(col in r)) || ilikeOk(r[col], il[1])); continue; }
    const m = /^(not\.)?(eq|neq|in|gt|gte|lt|lte|is)\.(.*)$/.exec(raw);
    if (!m) continue;
    const [, neg, op, v] = m;
    const vals = op === "in" ? v.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")) : [v];
    rows = rows.filter((r) => {
      if (!strict && !(col in r)) return true;
      const x = r[col];
      let ok;
      if (op === "eq") ok = String(x) === vals[0];
      else if (op === "neq") ok = String(x) !== vals[0];
      else if (op === "in") ok = vals.includes(String(x));
      else if (op === "is") ok = vals[0] === "null" ? x == null : String(x) === vals[0];
      else if (x == null) ok = false;
      else {
        const c = cmp(x, vals[0]);
        ok = op === "gt" ? c > 0 : op === "gte" ? c >= 0 : op === "lt" ? c < 0 : c <= 0;
      }
      return neg ? !ok : ok;
    });
  }
  return rows;
}
function applyOrderLimit(rows, params) {
  const order = params.getAll("order").join(",");
  if (order) {
    const keys = order.split(",").filter(Boolean).map((k) => { const [c, dir] = k.split("."); return [c, dir === "desc" ? -1 : 1]; });
    rows = [...rows].sort((a, b) => { for (const [c, d] of keys) { const r = cmp(a[c], b[c]); if (r) return r * d; } return 0; });
  }
  const offset = Number(params.get("offset") || 0);
  const limit = params.get("limit");
  if (offset || limit) rows = rows.slice(offset, limit ? offset + Number(limit) : undefined);
  return rows;
}
function addonRequest(table, req, url, body, res, headers) {
  const single = (req.headers.accept || "").includes("vnd.pgrst.object");
  const send = (status, data) => res.writeHead(status, { ...headers, "Content-Type": "application/json" }).end(JSON.stringify(data));
  if (!fixtures[table]) return send(404, { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` });
  for (const [col, raw] of url.searchParams) {
    if (!UUID_COLS.includes(col)) continue;
    const m = /^(eq|neq|in)\.(.*)$/.exec(raw);
    if (!m) continue;
    const vals = m[1] === "in" ? m[2].replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")) : [m[2]];
    if (vals.some((v) => v && !isUuid(v))) return send(400, { code: "22P02", message: `invalid input syntax for type uuid: "${vals.find((v) => !isUuid(v))}"` });
  }
  let matched = applyFilters(fixtures[table], url.searchParams, true);
  const finish = (rows, status = 200, total = rows.length) => {
    const count = total;
    headers["Content-Range"] = `0-${Math.max(count - 1, 0)}/${count}`;
    if (req.method === "HEAD") return res.writeHead(200, headers).end();
    if (single) {
      if (rows.length !== 1) {
        if ((url.searchParams.get("limit") === "1" || rows.length === 0) && rows.length === 0 && req.method === "GET") return send(200, null);
        if (rows.length === 0) return send(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
      }
      return send(status, rows[0] ?? null);
    }
    return send(status, rows);
  };
  let parsed = null;
  try { parsed = body ? JSON.parse(body) : null; } catch {}
  if (req.method === "GET" || req.method === "HEAD") return finish(applyOrderLimit(matched, url.searchParams), 200, matched.length);
  if (req.method === "POST") {
    const list = (Array.isArray(parsed) ? parsed : [parsed]).map((r) => ({
      ...(NO_ID.includes(table) ? {} : { id: crypto.randomUUID(), createdAt: new Date().toISOString() }), ...(DEFAULTS[table] ?? {}),
      ...(table === "BanquetPayment" ? { paid_on: new Date().toISOString().slice(0, 10) } : {}),
      ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)),
    }));
    for (const r of list) {
      if (table === "PosOrder" && fixtures.PosOrder.some((o) => o.owner_id === r.owner_id && o.order_no === r.order_no)) {
        return send(409, { code: "23505", message: 'duplicate key value violates unique constraint "PosOrder_owner_id_order_no_key"' });
      }
      for (const c of ["venue_id", "event_id", "order_id"]) {
        if (r[c] && !isUuid(r[c])) return send(400, { code: "22P02", message: "invalid input syntax for type uuid" });
      }
    }
    const conflict = url.searchParams.get("on_conflict");
    if (conflict && /ignore-duplicates/.test(req.headers.prefer || "")) {
      const cols = conflict.split(",");
      const added = list.filter((r) => !fixtures[table].some((x) => cols.every((c) => String(x[c]) === String(r[c]))));
      fixtures[table].push(...added);
      return finish(added, 201);
    }
    for (const keys of conflict ? [] : UNIQUE[table] ?? []) {
      if (list.some((r) => fixtures[table].some((x) => keys.every((c) => String(x[c]) === String(r[c]))))) {
        return send(409, { code: "23505", message: `duplicate key value violates unique constraint "${table}_${keys.join("_")}_key"` });
      }
    }
    if (conflict && /merge-duplicates/.test(req.headers.prefer || "")) {
      const cols = conflict.split(",");
      for (const r of list) {
        const old = fixtures[table].find((x) => cols.every((c) => String(x[c]) === String(r[c])));
        if (old) Object.assign(old, r); else fixtures[table].push(r);
      }
      return finish(list, 201);
    }
    if (table === "InventoryCountLine" && list.some((r) => fixtures.InventoryCountLine.some((x) => x.count_id === r.count_id && x.item_id === r.item_id))) {
      return send(409, { code: "23505", message: "duplicate key value violates unique constraint" });
    }
    fixtures[table].push(...list);
    return finish(list, 201);
  }
  if (req.method === "PATCH") {
    matched.forEach((r) => Object.assign(r, parsed));
    return finish(matched);
  }
  if (req.method === "DELETE") {
    if (table === "BanquetVenue" && matched.some((v) => fixtures.BanquetEvent.some((e) => e.venue_id === v.id))) {
      return send(409, { code: "23503", message: "violates foreign key constraint" });
    }
    const ids = new Set(matched.map((r) => r.id));
    fixtures[table] = fixtures[table].filter((r) => !ids.has(r.id));
    if (table === "PosOrder") fixtures.PosOrderItem = fixtures.PosOrderItem.filter((i) => !ids.has(i.order_id));
    if (table === "BanquetEvent") fixtures.BanquetPayment = fixtures.BanquetPayment.filter((p) => !ids.has(p.event_id));
    return finish(matched);
  }
  return send(405, { message: "method" });
}

// The inventory_move() function from 20261222_inventory.sql.
function inventoryMove(p, res) {
  const send = (status, data) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  if (!fixtures.InventoryItem) return send(404, { code: "PGRST202", message: "Could not find the function public.inventory_move in the schema cache" });
  const raise = (m) => send(400, { code: "P0001", message: m });
  globalThis.rpcCalls = (globalThis.rpcCalls || 0) + 1;
  if (!p.p_qty || p.p_qty <= 0) return raise("INVALID_QTY");
  if (!p.p_from_kind && !p.p_to_kind) return raise("NO_LOCATION");
  if (!isUuid(p.p_item)) return send(400, { code: "22P02", message: "invalid input syntax for type uuid" });
  const item = fixtures.InventoryItem.find((i) => i.id === p.p_item && i.owner_id === p.p_owner);
  if (!item) return raise("ITEM_NOT_FOUND");
  const at = (k, id) => fixtures.InventoryStock.find((s) => s.item_id === p.p_item && s.location_kind === k && s.location_id === id);
  if (p.p_from_kind) {
    const s = at(p.p_from_kind, p.p_from_id);
    const have = s?.qty ?? 0;
    if (have < p.p_qty) return raise("INSUFFICIENT_STOCK:" + have);
    s.qty -= p.p_qty;
  }
  if (p.p_to_kind) {
    const s = at(p.p_to_kind, p.p_to_id);
    if (s) s.qty += p.p_qty;
    else fixtures.InventoryStock.push({ owner_id: p.p_owner, item_id: p.p_item, location_kind: p.p_to_kind, location_id: p.p_to_id, qty: p.p_qty });
  }
  let cost = Number(item.cost_per_unit);
  if (p.p_type === "RECEIVE" && p.p_unit_cost != null) { item.cost_per_unit = Number(p.p_unit_cost); cost = Number(p.p_unit_cost); }
  const id = crypto.randomUUID();
  fixtures.InventoryMovement.push({ id, owner_id: p.p_owner, item_id: p.p_item, type: p.p_type, qty: p.p_qty, from_kind: p.p_from_kind, from_id: p.p_from_id, to_kind: p.p_to_kind, to_id: p.p_to_id, unit_cost: cost, supplier: p.p_supplier, bookingId: p.p_booking, count_id: p.p_count, reason: p.p_reason, created_by: p.p_user, created_by_name: p.p_user_name, createdAt: new Date().toISOString() });
  return send(200, id);
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    // Supabase Auth sign-up (owner signup route).
    if (url.pathname === "/auth/v1/signup") {
      let b = ""; req.on("data", (d) => (b += d));
      req.on("end", () => {
        const p = JSON.parse(b || "{}");
        globalThis.authSignups = (globalThis.authSignups || []).concat(p.email);
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: crypto.randomUUID(), email: p.email, user_metadata: p.data ?? {}, aud: "authenticated", role: "authenticated", created_at: new Date().toISOString(), identities: [{}] }));
      });
      return;
    }
    if (url.pathname.startsWith("/storage/v1/")) {
      req.resume();
      req.on("end", () => {
        const h = { "Content-Type": "application/json" };
        if (url.pathname.startsWith("/storage/v1/object/list/")) return res.writeHead(200, h).end("[]");
        if (req.method === "DELETE") return res.writeHead(200, h).end("[]");
        const key = url.pathname.replace("/storage/v1/object/", "");
        globalThis.uploads = (globalThis.uploads || 0) + 1;
        console.log("upload", key);
        return res.writeHead(200, h).end(JSON.stringify({ Key: key, Id: "x" }));
      });
      return;
    }
    // Test-only: change rows in place, e.g. move a punch into the past.
    //   POST /__patch/<table>  { "match": { "id": "..." }, "set": { ... } }
    if (url.pathname.startsWith("/__patch/") && req.method === "POST") {
      let b = ""; req.on("data", (d) => (b += d));
      req.on("end", () => {
        const t = url.pathname.slice(9);
        const { match = {}, set = {} } = JSON.parse(b || "{}");
        let n = 0;
        for (const r of fixtures[t] ?? []) if (Object.entries(match).every(([k, v]) => r[k] === v)) { Object.assign(r, set); n++; }
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ patched: n }));
      });
      return;
    }
    if (url.pathname.startsWith("/__fixtures/")) {
      const t = url.pathname.slice(12);
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(t === "_rpc" ? globalThis.rpcCalls || 0 : fixtures[t] ?? null));
    }
    if (url.pathname === "/rest/v1/rpc/inventory_move") {
      let body = ""; req.on("data", (d) => (body += d));
      req.on("end", () => inventoryMove(JSON.parse(body || "{}"), res));
      return;
    }
    const table = decodeURIComponent(url.pathname.replace(/^\/rest\/v1\//, "").split("/")[0]);
    if (ADDON.includes(table)) {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => addonRequest(table, req, url, body, res, {
        "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Content-Range",
      }));
      return;
    }
    if (process.env.NOCOLS && table === "User" && req.method === "PATCH") {
      let body = ""; req.on("data", (d) => (body += d));
      req.on("end", () => {
        const col = ["pos_enabled", "banquet_enabled", "inventory_enabled", "staffing_enabled"].find((c) => body.includes(c));
        if (!col) return res.writeHead(200, { "Content-Type": "application/json" }).end("[]");
        res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ code: "PGRST204", message: `Could not find the '${col}' column of 'User' in the schema cache` }));
      });
      return;
    }
    let rows = fixtures[table] ?? [];
    if (process.env.ADDON) rows = applyOrderLimit(applyFilters(rows, [...url.searchParams].filter(([, v]) => !/^(eq|in)\./.test(v)), false), new URLSearchParams());
    if (table === "Booking" && /Property\((name, ?)?owner_id\)/.test(url.searchParams.get("select") ?? "")) {
      rows = rows.map((b) => ({ ...b, Property: props.find((p) => p.id === b.propertyId) ?? null }));
    }
    for (const [col, raw] of url.searchParams) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(col) || col.includes(".")) continue;
      const il = /^ilike\.(.*)$/.exec(raw);
      if (il) { rows = rows.filter((r) => !(col in r) || ilikeOk(r[col], il[1])); continue; }
      const m = /^(eq|in)\.(.*)$/.exec(raw);
      if (!m) continue;
      const vals = m[1] === "in" ? m[2].replace(/^\(|\)$/g, "").split(",").map((v) => v.replace(/^"|"$/g, "")) : [m[2]];
      // Columns every real row has (null when unset): a missing key is null, not a wildcard.
      const nullable = ["reset_token", "temp_password"].includes(col);
      rows = rows.filter((r) => (!nullable && !(col in r)) || vals.includes(String(r[col])));
    }
    // MAXROWS=n: like PostgREST's max-rows, a GET returns at most n rows (after order/offset/limit).
    if (process.env.MAXROWS && req.method === "GET") rows = applyOrderLimit(rows, url.searchParams).slice(0, Number(process.env.MAXROWS));
    const headers = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "*",
      "Access-Control-Expose-Headers": "Content-Range",
      "Content-Range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`,
    };
    if (req.method === "OPTIONS") return res.writeHead(204, headers).end();
    if (req.method === "HEAD") return res.writeHead(200, headers).end();
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const single = (req.headers.accept || "").includes("vnd.pgrst.object");
      if (req.method !== "GET") {
        let parsed = {};
        try { parsed = JSON.parse(body || "{}"); } catch {}
        if (req.method === "DELETE") {
          fixtures[table] = (fixtures[table] ?? []).filter((r) => !rows.includes(r));
          // Like PostgREST with return=representation: the deleted rows.
          return res.writeHead(200, headers).end(JSON.stringify(rows));
        }
        if (req.method === "POST" && table === "Property") {
          const r = Array.isArray(parsed) ? parsed[0] : parsed;
          const col = ["id", "ourIcalToken"].find((c) => !r?.[c]);
          if (col) return res.writeHead(400, headers).end(JSON.stringify({ code: "23502", message: `null value in column "${col}" of relation "Property" violates not-null constraint` }));
        }
        let inserted = null;
        if (req.method === "POST" && fixtures[table]) {
          const list = Array.isArray(parsed) ? parsed : [parsed];
          for (const r of list) {
            if (table === "CommissionPayout") fixtures[table] = fixtures[table].filter((x) => !(x.owner_id === r.owner_id && x.month === r.month && x.person === r.person));
            const row = { id: "new-" + crypto.randomUUID(), createdAt: new Date().toISOString(), ...r };
            fixtures[table].push(row);
            inserted ??= row;
          }
        }
        if (req.method === "PATCH") {
          rows.forEach((r) => Object.assign(r, parsed));
          return res.writeHead(200, headers).end(JSON.stringify(single ? rows[0] ?? null : rows));
        }
        const row = inserted ?? (Array.isArray(parsed) ? parsed[0] ?? {} : { id: "new-" + Date.now(), ...parsed });
        return res.writeHead(single ? 200 : 201, headers).end(JSON.stringify(single ? row : [row]));
      }
      res.writeHead(200, headers).end(JSON.stringify(single ? rows[0] ?? null : rows));
    });
  })
  .listen(54321, () => console.log("mock supabase on :54321"));
