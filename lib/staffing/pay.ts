// Pay engine for staffing: turns worked time (approved time entries, or
// shifts when estimating) into hours by bucket and gross pay, with a
// line-by-line breakdown. Pure and dependency-free (tested with `npm test`),
// so the schedule's cost estimate and payroll always agree.
//
// How a minute is paid:
// 1. Each entry is split into minutes, less its unpaid break (taken from the
//    middle of the entry).
// 2. Every minute is tagged: overtime (beyond ot_daily_hours worked in the
//    same workday, i.e. the Manila date the entry started), night
//    (22:00-06:00), rest day, regular or special holiday (by the minute's own
//    Manila date).
// 3. Rules that match the minute are grouped by kind; in each kind the one
//    with the highest priority wins. A FIXED_RATE winner sets the hourly rate
//    (highest priority across kinds), MULTIPLIER winners multiply together.
//    An "exclusive" winner drops the other day kinds (WEEKDAY, HOLIDAY,
//    PROPERTY), e.g. a special day on a rest day pays 150%, not 130% × 130%.
// 4. A per-entry pay_override replaces the rules: { multiplier }, { rate }
//    (fixed hourly rate) or { total } (fixed amount for the entry).
//
// Pay types: HOURLY pays every minute. DAILY pays base_rate per workday
// plus each minute's premium above the hourly equivalent (base ÷ ot hours),
// and overtime in full. MONTHLY pays its share of the salary for the period
// plus the same premiums, with hourly = salary × 12 ÷ working days ÷ ot hours.

export type PayType = "HOURLY" | "DAILY" | "MONTHLY";
export type RuleKind = "WEEKDAY" | "TIME_OF_DAY" | "HOLIDAY" | "PROPERTY" | "OVERTIME";
export type RuleMode = "MULTIPLIER" | "FIXED_RATE";
export type HolidayType = "REGULAR" | "SPECIAL";

export interface RuleConfig {
  /** 0 = Sunday … 6 = Saturday. */
  weekdays?: number[];
  /** true: only on the employee's rest days; false: only on other days. */
  restDay?: boolean;
  /** Only on this kind of holiday, or any holiday. */
  holiday?: HolidayType | "ANY";
  /** Only on a holiday or a rest day. */
  premiumDay?: boolean;
  /** "HH:MM" window, may wrap past midnight. */
  from?: string;
  to?: string;
  propertyIds?: string[];
  /** When this rule wins, ignore the other day kinds' rules. */
  exclusive?: boolean;
}

export interface PayRule {
  id: string;
  name: string;
  kind: RuleKind;
  config: RuleConfig;
  mode: RuleMode;
  value: number;
  priority: number;
  isActive?: boolean;
}

export type PayOverride = { multiplier: number } | { rate: number } | { total: number };

export interface WorkEntry {
  id: string;
  start: string; // ISO
  end: string; // ISO
  breakMinutes?: number;
  propertyId?: string | null;
  override?: PayOverride | null;
}

export interface PayEmployee {
  id: string;
  payType: PayType;
  baseRate: number;
  restDays: number[];
}

export interface Holiday {
  date: string;
  type: HolidayType;
  name: string;
}

export interface PaySettings {
  otDailyHours: number;
  monthlyDivisorDays: number;
}

export interface PayInput {
  employee: PayEmployee;
  entries: WorkEntry[];
  rules: PayRule[];
  holidays: Holiday[];
  settings: PaySettings;
  /** Paid leave hours in the period, paid at the hourly equivalent (HOURLY, DAILY). */
  leaveHours?: number;
  /** MONTHLY: share of the monthly salary this period pays (0.5 for semi-monthly). */
  salaryShare?: number;
}

export interface PayLineItem {
  entryId: string | null;
  workday: string | null;
  label: string;
  minutes: number;
  /** Per hour; null for fixed amounts. */
  rate: number | null;
  amount: number;
}

export interface PayResult {
  hours: {
    worked: number;
    regular: number;
    overtime: number;
    night: number;
    holiday: number;
    restDay: number;
    leave: number;
  };
  daysWorked: number;
  hourly: number;
  gross: number;
  lines: PayLineItem[];
}

const MIN = 60_000;
const MANILA = 8 * 60 * MIN;
const NIGHT_FROM = 22 * 60;
const NIGHT_TO = 6 * 60;
const DAY_KINDS: RuleKind[] = ["WEEKDAY", "HOLIDAY", "PROPERTY"];

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const hours = (minutes: number) => round2(minutes / 60);
const clock = (hhmm: string | undefined) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const inWindow = (minute: number, from: number, to: number) =>
  from <= to ? minute >= from && minute < to : minute >= from || minute < to;

/** Manila date "YYYY-MM-DD" of a UTC time in ms. */
export function manilaDate(ms: number) {
  return new Date(ms + MANILA).toISOString().slice(0, 10);
}

/** The worker's hourly rate (or hourly equivalent) before premiums. */
export function hourlyRate(employee: PayEmployee, settings: PaySettings) {
  const ot = settings.otDailyHours || 8;
  if (employee.payType === "DAILY") return employee.baseRate / ot;
  if (employee.payType === "MONTHLY") return (employee.baseRate * 12) / (settings.monthlyDivisorDays || 261) / ot;
  return employee.baseRate;
}

interface Tag {
  date: string;
  weekday: number;
  minuteOfDay: number;
  overtime: boolean;
  night: boolean;
  restDay: boolean;
  holiday: Holiday | null;
}

function matches(rule: PayRule, t: Tag, propertyId: string | null | undefined) {
  const c = rule.config ?? {};
  if (rule.kind === "OVERTIME" && !t.overtime) return false;
  if (rule.kind === "HOLIDAY" && !t.holiday) return false;
  if (rule.kind === "TIME_OF_DAY" && (clock(c.from) === null || clock(c.to) === null)) return false;
  if (rule.kind === "PROPERTY" && !c.propertyIds?.length) return false;
  if (rule.kind === "WEEKDAY" && !c.weekdays?.length && c.restDay === undefined) return false;

  if (c.weekdays?.length && !c.weekdays.includes(t.weekday)) return false;
  if (c.restDay !== undefined && c.restDay !== t.restDay) return false;
  if (c.holiday && (!t.holiday || (c.holiday !== "ANY" && c.holiday !== t.holiday.type))) return false;
  if (c.premiumDay && !(t.restDay || t.holiday)) return false;
  const from = clock(c.from);
  const to = clock(c.to);
  if (from !== null && to !== null && from !== to && !inWindow(t.minuteOfDay, from, to)) return false;
  if (c.propertyIds?.length && !(propertyId && c.propertyIds.includes(propertyId))) return false;
  return true;
}

/** The rules that pay one minute: hourly rate (null = the worker's own) and multiplier. */
function rateFor(rules: PayRule[], t: Tag, propertyId: string | null | undefined) {
  const best = new Map<RuleKind, PayRule>();
  for (const r of rules) {
    if (r.isActive === false || !matches(r, t, propertyId)) continue;
    const cur = best.get(r.kind);
    if (!cur || r.priority > cur.priority || (r.priority === cur.priority && r.value > cur.value)) best.set(r.kind, r);
  }
  let winners = [...best.values()];
  const exclusive = winners
    .filter((r) => r.config?.exclusive && DAY_KINDS.includes(r.kind))
    .sort((a, b) => b.priority - a.priority)[0];
  if (exclusive) winners = winners.filter((r) => r === exclusive || !DAY_KINDS.includes(r.kind));

  let fixed: PayRule | null = null;
  let multiplier = 1;
  for (const r of winners) {
    if (r.mode === "FIXED_RATE") {
      if (!fixed || r.priority > fixed.priority) fixed = r;
    } else multiplier *= r.value;
  }
  return { fixedRate: fixed ? fixed.value : null, multiplier, names: winners.map((r) => r.name) };
}

function tagLabel(t: Tag) {
  const parts: string[] = [];
  if (t.holiday) parts.push(t.holiday.type === "REGULAR" ? `Regular holiday (${t.holiday.name})` : `Special day (${t.holiday.name})`);
  if (t.restDay) parts.push("Rest day");
  if (t.overtime) parts.push("Overtime");
  if (t.night) parts.push("Night");
  return parts.length ? parts.join(" + ") : "Regular";
}

export function computePay(input: PayInput): PayResult {
  const { employee, settings } = input;
  const hourly = hourlyRate(employee, settings);
  const otLimit = Math.round((settings.otDailyHours || 8) * 60);
  const holidayOn = new Map(input.holidays.map((h) => [h.date, h]));
  const rest = new Set(employee.restDays);
  const premiumOnly = employee.payType !== "HOURLY";

  const totals = { worked: 0, regular: 0, overtime: 0, night: 0, holiday: 0, restDay: 0 };
  const workedByDay = new Map<string, number>();
  const daysPaid = new Set<string>();
  const lines = new Map<string, PayLineItem>();
  const addLine = (key: string, item: Omit<PayLineItem, "minutes" | "amount">, minutes: number, amount: number) => {
    const cur = lines.get(key);
    if (cur) {
      cur.minutes += minutes;
      cur.amount += amount;
    } else lines.set(key, { ...item, minutes, amount });
  };

  const entries = [...input.entries]
    .map((e) => ({ ...e, s: Date.parse(e.start), x: Date.parse(e.end) }))
    .filter((e) => Number.isFinite(e.s) && Number.isFinite(e.x) && e.x > e.s)
    .sort((a, b) => a.s - b.s);

  for (const e of entries) {
    const workday = manilaDate(e.s);
    const length = Math.round((e.x - e.s) / MIN);
    const breakMin = Math.min(Math.max(0, Math.round(e.breakMinutes ?? 0)), length);
    // The unpaid break is taken from the middle of the entry.
    const breakFrom = Math.floor((length - breakMin) / 2);
    const breakTo = breakFrom + breakMin;
    const o = e.override ?? null;
    const fixedTotal = o && "total" in o ? o.total : null;
    let entryMinutes = 0;

    for (let i = 0; i < length; i++) {
      if (i >= breakFrom && i < breakTo) continue;
      const ms = e.s + i * MIN;
      const local = new Date(ms + MANILA);
      const date = local.toISOString().slice(0, 10);
      const minuteOfDay = local.getUTCHours() * 60 + local.getUTCMinutes();
      const done = workedByDay.get(workday) ?? 0;
      workedByDay.set(workday, done + 1);
      const t: Tag = {
        date,
        weekday: local.getUTCDay(),
        minuteOfDay,
        overtime: done >= otLimit,
        night: inWindow(minuteOfDay, NIGHT_FROM, NIGHT_TO),
        restDay: rest.has(local.getUTCDay()),
        holiday: holidayOn.get(date) ?? null,
      };
      entryMinutes++;
      totals.worked++;
      if (t.overtime) totals.overtime++;
      else totals.regular++;
      if (t.night) totals.night++;
      if (t.holiday) totals.holiday++;
      if (t.restDay) totals.restDay++;
      if (fixedTotal !== null) continue;

      let rate: number;
      let multiplier: number;
      let label = tagLabel(t);
      if (o && "multiplier" in o) {
        rate = hourly;
        multiplier = o.multiplier;
        label = `${label} (× ${o.multiplier})`;
      } else if (o && "rate" in o) {
        rate = o.rate;
        multiplier = 1;
        label = `${label} (fixed rate)`;
      } else {
        const r = rateFor(input.rules, t, e.propertyId);
        rate = r.fixedRate ?? hourly;
        multiplier = r.multiplier;
      }
      let perHour = rate * multiplier;
      // Day rate and salary already pay the ordinary hourly equivalent of
      // non-overtime minutes; only the premium on top is added here.
      if (premiumOnly && !t.overtime) {
        perHour = Math.max(0, perHour - hourly);
        daysPaid.add(workday);
        if (perHour === 0) continue;
        label = `${label} premium`;
      }
      const key = `${e.id}|${label}|${perHour}`;
      addLine(key, { entryId: e.id, workday, label, rate: round2(perHour) }, 1, perHour / 60);
    }

    if (fixedTotal !== null) {
      addLine(`${e.id}|total`, { entryId: e.id, workday, label: "Fixed amount for the shift", rate: null }, entryMinutes, fixedTotal);
    }
  }

  const out: PayLineItem[] = [];
  if (employee.payType === "DAILY" && daysPaid.size) {
    out.push({
      entryId: null,
      workday: null,
      label: `Day rate × ${daysPaid.size}`,
      minutes: 0,
      rate: null,
      amount: round2(employee.baseRate * daysPaid.size),
    });
  }
  if (employee.payType === "MONTHLY") {
    const share = input.salaryShare ?? 1;
    out.push({ entryId: null, workday: null, label: "Salary for the period", minutes: 0, rate: null, amount: round2(employee.baseRate * share) });
  }
  for (const l of lines.values()) out.push({ ...l, amount: round2(l.amount) });
  const leave = Math.max(0, input.leaveHours ?? 0);
  if (leave && employee.payType !== "MONTHLY") {
    out.push({ entryId: null, workday: null, label: "Paid leave", minutes: Math.round(leave * 60), rate: round2(hourly), amount: round2(leave * hourly) });
  }

  return {
    hours: {
      worked: hours(totals.worked),
      regular: hours(totals.regular),
      overtime: hours(totals.overtime),
      night: hours(totals.night),
      holiday: hours(totals.holiday),
      restDay: hours(totals.restDay),
      leave: round2(leave),
    },
    daysWorked: new Set([...workedByDay.keys()]).size,
    hourly: round2(hourly),
    gross: round2(out.reduce((t, l) => t + l.amount, 0)),
    lines: out,
  };
}

/** Starting rules for a Philippine account. Owners should confirm them against current DOLE rules. */
export const DEFAULT_PH_RULES: Omit<PayRule, "id">[] = [
  { name: "Overtime", kind: "OVERTIME", config: {}, mode: "MULTIPLIER", value: 1.25, priority: 0 },
  { name: "Overtime on a holiday or rest day", kind: "OVERTIME", config: { premiumDay: true }, mode: "MULTIPLIER", value: 1.3, priority: 10 },
  { name: "Night differential", kind: "TIME_OF_DAY", config: { from: "22:00", to: "06:00" }, mode: "MULTIPLIER", value: 1.1, priority: 0 },
  { name: "Rest day", kind: "WEEKDAY", config: { restDay: true }, mode: "MULTIPLIER", value: 1.3, priority: 0 },
  { name: "Regular holiday", kind: "HOLIDAY", config: { holiday: "REGULAR" }, mode: "MULTIPLIER", value: 2, priority: 0 },
  { name: "Special non-working day", kind: "HOLIDAY", config: { holiday: "SPECIAL" }, mode: "MULTIPLIER", value: 1.3, priority: 0 },
  {
    name: "Special day on a rest day",
    kind: "HOLIDAY",
    config: { holiday: "SPECIAL", restDay: true, exclusive: true },
    mode: "MULTIPLIER",
    value: 1.5,
    priority: 10,
  },
];

const RULE_KINDS: RuleKind[] = ["WEEKDAY", "TIME_OF_DAY", "HOLIDAY", "PROPERTY", "OVERTIME"];

/** Checks a rule from a form; returns the clean rule or why it's wrong. */
export function readRule(raw: Record<string, unknown>): Omit<PayRule, "id"> | string {
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "";
  if (!name) return "Give the rule a name.";
  const kind = raw.kind as RuleKind;
  if (!RULE_KINDS.includes(kind)) return "Unknown rule kind.";
  const mode = raw.mode === "FIXED_RATE" ? "FIXED_RATE" : raw.mode === "MULTIPLIER" ? "MULTIPLIER" : null;
  if (!mode) return "Choose multiplier or fixed rate.";
  const value = Number(raw.value);
  if (!Number.isFinite(value) || value < 0 || value > (mode === "MULTIPLIER" ? 10 : 100_000)) {
    return mode === "MULTIPLIER" ? "Multiplier must be between 0 and 10." : "Rate must be ₱0 or more.";
  }
  const priority = Number.isInteger(Number(raw.priority)) ? Number(raw.priority) : 0;
  const c = (raw.config && typeof raw.config === "object" ? raw.config : {}) as Record<string, unknown>;
  const config: RuleConfig = {};
  if (Array.isArray(c.weekdays)) {
    const days = [...new Set(c.weekdays.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (days.length) config.weekdays = days.sort();
  }
  if (typeof c.restDay === "boolean") config.restDay = c.restDay;
  if (c.holiday === "REGULAR" || c.holiday === "SPECIAL" || c.holiday === "ANY") config.holiday = c.holiday;
  if (c.premiumDay === true) config.premiumDay = true;
  if (c.exclusive === true) config.exclusive = true;
  if (c.from !== undefined || c.to !== undefined) {
    if (clock(c.from as string) === null || clock(c.to as string) === null) return "Times must be HH:MM.";
    config.from = c.from as string;
    config.to = c.to as string;
  }
  if (Array.isArray(c.propertyIds)) {
    const ids = c.propertyIds.filter((x): x is string => typeof x === "string" && !!x);
    if (ids.length) config.propertyIds = [...new Set(ids)];
  }
  if (kind === "WEEKDAY" && !config.weekdays && config.restDay === undefined) return "Pick the weekdays, or rest days.";
  if (kind === "TIME_OF_DAY" && !config.from) return "Set the time window.";
  if (kind === "HOLIDAY" && !config.holiday) return "Pick the kind of holiday.";
  if (kind === "PROPERTY" && !config.propertyIds) return "Pick at least one unit.";
  return { name, kind, config, mode, value, priority, isActive: raw.isActive !== false };
}

/** Checks a per-shift override; null clears it. */
export function readOverride(raw: unknown): PayOverride | null | string {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "object") return "Invalid pay override.";
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== "");
  if (keys.length !== 1) return "Use one of multiplier, rate or total.";
  const n = Number(o[keys[0]]);
  if (!Number.isFinite(n) || n < 0) return "Pay override must be a number, 0 or more.";
  if (keys[0] === "multiplier") return n > 10 ? "Multiplier must be 10 or less." : { multiplier: n };
  if (keys[0] === "rate") return { rate: n };
  if (keys[0] === "total") return { total: n };
  return "Use one of multiplier, rate or total.";
}
