"use client";
// Staffing setup (owners): each person's pay and permissions, pay rules
// with a calculator to check them, holidays, leave types and settings.
import { useConfirm } from "@/components/feedback";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Calculator, KeyRound, LocateFixed, Pencil, Plus, Tablet, Trash2, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  AddonPage,
  Btn,
  Card,
  EmptyState,
  ErrorBanner,
  LoadError,
  Field,
  Modal,
  Pill,
  apiJson,
  formatPeso,
  inputClass,
  type PillTone,
} from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { computePay, type PayRule, type PayType, type RuleKind } from "@/lib/staffing/pay";
import { parseShift, shiftTimestamps } from "@/lib/staffing/parseShift";

interface Employee {
  id: string;
  name: string;
  role: string | null;
  userId: string | null;
  email: string | null;
  loginStatus: string | null;
  payType: PayType;
  baseRate: number;
  hasPin: boolean;
  canSchedule: boolean;
  canApproveTimesheets: boolean;
  canApproveLeave: boolean;
  color: string | null;
  isActive: boolean;
  restDays: number[];
}
interface Settings {
  require_shift_acceptance: boolean;
  allow_self_timesheets: boolean;
  allow_auto_swaps: boolean;
  auto_clockout_time: string | null;
  late_grace_minutes: number;
  ip_allowlist: string[];
  geofence: { propertyId: string | null; lat: number; lng: number; radius_m: number }[] | null;
  kiosk_photo: boolean;
  leave_visibility: "OWN" | "APPROVED" | "ALL";
  pay_period: "SEMI_MONTHLY" | "WEEKLY" | "MONTHLY";
  ot_daily_hours: number;
  daily_hour_cap: number;
  weekly_hour_cap: number;
  min_rest_hours: number;
  monthly_divisor_days: number;
}
interface Holiday {
  id: string;
  date: string;
  name: string;
  type: "REGULAR" | "SPECIAL";
}
interface LeaveType {
  id: string;
  name: string;
  paid: boolean;
  countsAgainstAllowance: boolean;
  color: string | null;
  isActive: boolean;
}
interface Setup {
  settings: Settings;
  employees: Employee[];
  rules: PayRule[];
  holidays: Holiday[];
  leaveTypes: LeaveType[];
  properties: { id: string; name: string }[];
  kiosks?: { id: string; name: string; lastSeenAt: string | null; createdAt: string }[];
  warnings: string[];
}
interface FenceDraft {
  key: number;
  propertyId: string;
  lat: string;
  lng: string;
  radiusM: string;
}

type Tab = "people" | "rules" | "calendar" | "settings";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PAY_LABEL: Record<PayType, string> = { HOURLY: "per hour", DAILY: "per day", MONTHLY: "per month" };
const KIND_LABEL: Record<RuleKind, string> = {
  OVERTIME: "Overtime",
  TIME_OF_DAY: "Time of day",
  WEEKDAY: "Day of week",
  HOLIDAY: "Holiday",
  PROPERTY: "Unit",
};

function useNotice() {
  const [notice, setNotice] = useState("");
  const node = notice ? (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--green)]/30 bg-[var(--green)]/10 px-4 py-3 text-sm">
      <span className="flex-1">{notice}</span>
      <button type="button" onClick={() => setNotice("")} className="text-xs font-semibold opacity-70 hover:opacity-100">
        Dismiss
      </button>
    </div>
  ) : null;
  return [node, setNotice] as const;
}

export default function StaffSetupPage() {
  const [data, setData] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useNotice();
  const [tab, setTab] = useState<Tab>("people");

  useEffect(() => {
    document.title = "Staff setup";
  }, []);

  const load = useCallback(() => {
    apiJson<Setup>("/api/owner/staff/settings").then(
      (d) => {
        setData(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, []);
  useEffect(load, [load]);

  const save = useCallback(
    async (json: Record<string, unknown>, message: string) => {
      await apiJson("/api/owner/staff/settings", { method: "PATCH", json });
      setNotice(message);
      setError("");
      load();
    },
    [load, setNotice]
  );

  return (
    <AddonPage feature="staffing" title="Staff setup" subtitle="Pay, permissions, pay rules, holidays and how the time clock works.">
      <ErrorBanner message={data ? error : ""} onClose={() => setError("")} />
      {notice}
      {data?.warnings.map((w) => (
        <p key={w} className="mb-3 rounded-xl bg-[var(--amber)]/10 px-4 py-3 text-sm">
          {w}
        </p>
      ))}
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-[var(--bg-2)] p-1" role="tablist">
        {(
          [
            ["people", "People"],
            ["rules", "Pay rules"],
            ["calendar", "Holidays & leave"],
            ["settings", "Settings"],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "h-9 flex-1 whitespace-nowrap rounded-lg px-4 text-sm font-bold",
              tab === id ? "bg-[var(--brand-surface)] text-[var(--brand-text)] shadow-[var(--shadow-s)]" : "text-[var(--brand-text-muted)]"
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {!data ? (
        error ? <LoadError what="staff setup" onRetry={load} /> : <SkeletonList rows={5} label="Loading staff setup" />
      ) : tab === "people" ? (
        <PeopleTab data={data} save={save} />
      ) : tab === "rules" ? (
        <RulesTab data={data} save={save} onError={setError} />
      ) : tab === "calendar" ? (
        <CalendarTab data={data} save={save} onError={setError} />
      ) : (
        <SettingsTab data={data} save={save} onError={setError} />
      )}
    </AddonPage>
  );
}

type Save = (json: Record<string, unknown>, message: string) => Promise<void>;

/** Like Field, for groups of buttons: a div, not a label. */
function Group({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("block", className)}>
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-[var(--brand-text-muted)]">{hint}</span>}
    </div>
  );
}

/* ── People ────────────────────────────────────────────────────── */

function DayChips({ value, onChange, label }: { value: number[]; onChange: (v: number[]) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {WEEKDAYS.map((d, i) => {
        const on = value.includes(i);
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== i) : [...value, i].sort())}
            className={cn(
              "h-9 min-w-11 rounded-lg border px-2 text-xs font-bold",
              on ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white" : "border-[var(--brand-border)] text-[var(--brand-text-muted)]"
            )}
          >
            {d}
          </button>
        );
      })}
    </div>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--brand-border)] px-3 py-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4" />
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {hint && <span className="block text-xs text-[var(--brand-text-muted)]">{hint}</span>}
      </span>
    </label>
  );
}

function PeopleTab({ data, save }: { data: Setup; save: Save }) {
  const [edit, setEdit] = useState<Employee | null>(null);
  const [adding, setAdding] = useState(false);
  const people = [...data.employees].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name));

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--brand-text-muted)]">
          Everyone on the Team page is here. Add people who never sign in (a part-time cleaner, say) to schedule them too.
        </p>
        <Btn onClick={() => setAdding(true)}>
          <UserPlus size={16} /> Add person without login
        </Btn>
      </div>
      <Card className="overflow-hidden">
        {people.length === 0 ? (
          <EmptyState icon={<Users size={20} />} title="No one on the team yet">
            Invite your team on the Team page; they show up here.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-[var(--brand-border)]">
            {people.map((e) => (
              <li key={e.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3", !e.isActive && "opacity-60")}>
                <div className="min-w-44 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{e.name}</span>
                    {!e.isActive && <Pill>Inactive</Pill>}
                    {!e.userId && <Pill tone="violet">No login</Pill>}
                  </div>
                  <div className="text-xs text-[var(--brand-text-muted)]">
                    {e.email ?? "Kiosk PIN only"}
                    {e.role ? ` · ${e.role}` : ""}
                  </div>
                </div>
                <div className="text-sm">
                  {e.baseRate > 0 ? (
                    <span className="font-semibold tabular-nums">
                      {formatPeso(e.baseRate)} <span className="font-normal text-[var(--brand-text-muted)]">{PAY_LABEL[e.payType]}</span>
                    </span>
                  ) : (
                    <span className="text-[var(--amber)]">No pay rate yet</span>
                  )}
                  <div className="text-xs text-[var(--brand-text-muted)]">
                    Rest {e.restDays.length ? e.restDays.map((d) => WEEKDAYS[d]).join(", ") : "none"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {e.canSchedule && <Pill tone="teal">Schedules</Pill>}
                  {e.canApproveTimesheets && <Pill tone="blue">Timesheets</Pill>}
                  {e.canApproveLeave && <Pill tone="blue">Leave</Pill>}
                  {e.hasPin && (
                    <Pill tone="green">
                      <KeyRound size={11} className="mr-0.5 inline" />
                      PIN
                    </Pill>
                  )}
                </div>
                <Btn size="sm" aria-label={`Edit ${e.name}`} onClick={() => setEdit(e)}>
                  <Pencil size={14} /> Edit
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {edit && <EmployeeDialog employee={edit} save={save} onClose={() => setEdit(null)} />}
      {adding && <AddPersonDialog save={save} onClose={() => setAdding(false)} />}
    </>
  );
}

function EmployeeDialog({ employee, save, onClose }: { employee: Employee; save: Save; onClose: () => void }) {
  const [f, setF] = useState({ ...employee, baseRate: String(employee.baseRate || ""), pin: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await save(
        {
          kind: "employee",
          id: employee.id,
          ...(employee.userId ? {} : { name: f.name }),
          payType: f.payType,
          baseRate: f.baseRate === "" ? 0 : f.baseRate,
          restDays: f.restDays,
          canSchedule: f.canSchedule,
          canApproveTimesheets: f.canApproveTimesheets,
          canApproveLeave: f.canApproveLeave,
          isActive: f.isActive,
          ...(f.pin ? { pin: f.pin } : {}),
        },
        `${f.name} saved.`
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setBusy(false);
  }

  async function clearPin() {
    setBusy(true);
    try {
      await save({ kind: "employee", id: employee.id, pin: "" }, `${employee.name}'s PIN removed.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setBusy(false);
  }

  return (
    <Modal
      title={employee.name}
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant="primary" disabled={busy} onClick={submit}>
            {busy ? "Saving…" : "Save"}
          </Btn>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {!employee.userId && (
          <Field label="Name" className="sm:col-span-2">
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={inputClass} maxLength={100} />
          </Field>
        )}
        <Field label="Paid">
          <select value={f.payType} onChange={(e) => setF({ ...f, payType: e.target.value as PayType })} className={inputClass}>
            <option value="HOURLY">By the hour</option>
            <option value="DAILY">By the day</option>
            <option value="MONTHLY">Monthly salary</option>
          </select>
        </Field>
        <Field label={`Rate (₱ ${PAY_LABEL[f.payType]})`}>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={f.baseRate}
            onChange={(e) => setF({ ...f, baseRate: e.target.value })}
            className={inputClass}
            placeholder="0.00"
          />
        </Field>
        <Group label="Rest days" hint="Work on these days pays the rest-day rate." className="sm:col-span-2">
          <DayChips value={f.restDays} onChange={(restDays) => setF({ ...f, restDays })} label="Rest days" />
        </Group>
        <div className="grid gap-2 sm:col-span-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Can also</p>
          <Toggle checked={f.canSchedule} onChange={(canSchedule) => setF({ ...f, canSchedule })} label="Build and publish the schedule" hint="Without seeing pay." />
          <Toggle
            checked={f.canApproveTimesheets}
            onChange={(canApproveTimesheets) => setF({ ...f, canApproveTimesheets })}
            label="Approve timesheets"
          />
          <Toggle checked={f.canApproveLeave} onChange={(canApproveLeave) => setF({ ...f, canApproveLeave })} label="Approve leave and swaps" />
        </div>
        <Field
          label={employee.hasPin ? "New kiosk PIN" : "Kiosk PIN"}
          hint={employee.hasPin ? "Leave blank to keep the current PIN." : "4 to 6 digits, for clocking in on a shared tablet."}
        >
          <input
            inputMode="numeric"
            autoComplete="off"
            value={f.pin}
            onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "").slice(0, 6) })}
            className={inputClass}
            placeholder="••••"
          />
        </Field>
        <div className="flex items-end gap-2">
          {employee.hasPin && (
            <Btn size="sm" variant="danger" disabled={busy} onClick={clearPin}>
              Remove PIN
            </Btn>
          )}
        </div>
        <div className="sm:col-span-2">
          <Toggle checked={f.isActive} onChange={(isActive) => setF({ ...f, isActive })} label="On the schedule" hint="Turn off for people who left. Their history stays." />
        </div>
      </div>
    </Modal>
  );
}

function AddPersonDialog({ save, onClose }: { save: Save; onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (!name.trim()) return setError("Give their name.");
    setBusy(true);
    try {
      await save({ kind: "employee_add", name }, `${name.trim()} added. Set their pay and a kiosk PIN next.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add.");
    }
    setBusy(false);
  }
  return (
    <Modal
      title="Add person without login"
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant="primary" disabled={busy} onClick={submit}>
            {busy ? "Adding…" : "Add"}
          </Btn>
        </>
      }
    >
      <Field label="Name" hint="They clock in with a PIN on the kiosk; they can't sign in to Integrio.">
        <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} maxLength={100} autoFocus />
      </Field>
    </Modal>
  );
}

/* ── Pay rules ─────────────────────────────────────────────────── */

function describeRule(r: PayRule, properties: { id: string; name: string }[]) {
  const c = r.config ?? {};
  const amount = r.mode === "FIXED_RATE" ? `${formatPeso(r.value)} an hour` : `× ${r.value}`;
  const where: string[] = [];
  if (r.kind === "OVERTIME") where.push(c.premiumDay ? "overtime on holidays and rest days" : "overtime");
  if (c.holiday) where.push(c.holiday === "ANY" ? "any holiday" : c.holiday === "REGULAR" ? "regular holidays" : "special days");
  if (c.weekdays?.length) where.push(c.weekdays.map((d) => WEEKDAYS[d]).join(", "));
  if (c.restDay === true) where.push(r.kind === "HOLIDAY" ? "falling on a rest day" : "rest days");
  if (c.restDay === false) where.push("not on rest days");
  if (c.from && c.to) where.push(`${c.from} to ${c.to}`);
  if (c.propertyIds?.length) where.push(c.propertyIds.map((id) => properties.find((p) => p.id === id)?.name ?? "a unit").join(", "));
  return `${amount} · ${where.join(", ")}${c.exclusive ? " (instead of the rest-day rate)" : ""}`;
}

interface RuleDraft {
  id?: string;
  name: string;
  kind: RuleKind;
  mode: "MULTIPLIER" | "FIXED_RATE";
  value: string;
  priority: string;
  isActive: boolean;
  weekdays: number[];
  restDay: "" | "yes" | "no";
  holiday: "" | "REGULAR" | "SPECIAL" | "ANY";
  premiumDay: boolean;
  exclusive: boolean;
  from: string;
  to: string;
  propertyIds: string[];
}

const toDraft = (r?: PayRule): RuleDraft => ({
  id: r?.id,
  name: r?.name ?? "",
  kind: r?.kind ?? "WEEKDAY",
  mode: r?.mode ?? "MULTIPLIER",
  value: r ? String(r.value) : "",
  priority: String(r?.priority ?? 0),
  isActive: r?.isActive !== false,
  weekdays: r?.config.weekdays ?? [],
  restDay: r?.config.restDay === true ? "yes" : r?.config.restDay === false ? "no" : "",
  holiday: r?.config.holiday ?? (r?.kind === "HOLIDAY" ? "REGULAR" : ""),
  premiumDay: !!r?.config.premiumDay,
  exclusive: !!r?.config.exclusive,
  from: r?.config.from ?? "22:00",
  to: r?.config.to ?? "06:00",
  propertyIds: r?.config.propertyIds ?? [],
});

function fromDraft(d: RuleDraft) {
  const config: Record<string, unknown> = {};
  if (d.kind === "WEEKDAY" && d.weekdays.length) config.weekdays = d.weekdays;
  if (d.restDay) config.restDay = d.restDay === "yes";
  if (d.kind === "HOLIDAY" && d.holiday) config.holiday = d.holiday;
  if (d.kind === "OVERTIME" && d.premiumDay) config.premiumDay = true;
  if (d.kind === "HOLIDAY" && d.exclusive) config.exclusive = true;
  if (d.kind === "TIME_OF_DAY") {
    config.from = d.from;
    config.to = d.to;
  }
  if (d.kind === "PROPERTY") config.propertyIds = d.propertyIds;
  return { kind: "rule", ruleKind: d.kind, id: d.id, name: d.name, mode: d.mode, value: d.value, priority: Number(d.priority) || 0, isActive: d.isActive, config };
}

function RulesTab({ data, save, onError }: { data: Setup; save: Save; onError: (m: string) => void }) {
  const ask = useConfirm();
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const kinds: RuleKind[] = ["OVERTIME", "TIME_OF_DAY", "WEEKDAY", "HOLIDAY", "PROPERTY"];

  async function remove(r: PayRule) {
    if (!(await ask({ title: `Delete the rule "${r.name}"?`, body: "Pay already worked out isn't changed.", confirmLabel: "Delete rule", danger: true }))) return;
    try {
      await save({ kind: "rule_delete", id: r.id }, `${r.name} deleted.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't delete.");
    }
  }

  return (
    <>
      <p className="mb-3 rounded-xl bg-[var(--blue)]/10 px-4 py-3 text-sm">
        These start from Philippine labor rules: overtime +25% (+30% on holidays and rest days), night differential +10% from 10 PM to
        6 AM, rest day +30%, regular holiday 200%, special day 130% (150% on a rest day). Check them against current DOLE rules before
        you run payroll, and use the calculator below to see what a shift pays.
      </p>
      <div className="mb-3 flex justify-end">
        <Btn variant="primary" onClick={() => setDraft(toDraft())}>
          <Plus size={16} /> Add rule
        </Btn>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {kinds.map((k) => {
          const rules = data.rules.filter((r) => r.kind === k);
          return (
            <Card key={k} className="p-4">
              <h3 className="mb-2 text-sm font-bold">{KIND_LABEL[k]}</h3>
              {rules.length === 0 ? (
                <p className="text-sm text-[var(--brand-text-muted)]">No rules.</p>
              ) : (
                <ul className="divide-y divide-[var(--brand-border)]">
                  {rules.map((r) => (
                    <li key={r.id} className={cn("flex items-center gap-2 py-2", r.isActive === false && "opacity-60")}>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                          {r.name}
                          {r.isActive === false && <Pill>Off</Pill>}
                        </div>
                        <div className="text-xs text-[var(--brand-text-muted)]">{describeRule(r, data.properties)}</div>
                      </div>
                      <Btn size="sm" aria-label={`Edit ${r.name}`} onClick={() => setDraft(toDraft(r))}>
                        <Pencil size={14} />
                      </Btn>
                      <Btn size="sm" variant="danger" aria-label={`Delete ${r.name}`} onClick={() => remove(r)}>
                        <Trash2 size={14} />
                      </Btn>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
        <PayCalculator data={data} />
      </div>
      {draft && <RuleDialog draft={draft} properties={data.properties} save={save} onClose={() => setDraft(null)} />}
    </>
  );
}

function RuleDialog({
  draft: initial,
  properties,
  save,
  onClose,
}: {
  draft: RuleDraft;
  properties: { id: string; name: string }[];
  save: Save;
  onClose: () => void;
}) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<RuleDraft>) => setD((x) => ({ ...x, ...patch }));

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await save(fromDraft(d), `${d.name.trim() || "Rule"} saved.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setBusy(false);
  }

  return (
    <Modal
      title={d.id ? "Edit pay rule" : "Add pay rule"}
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant="primary" disabled={busy} onClick={submit}>
            {busy ? "Saving…" : "Save rule"}
          </Btn>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2">
          <input value={d.name} onChange={(e) => set({ name: e.target.value })} className={inputClass} maxLength={80} placeholder="e.g. Sunday premium" />
        </Field>
        <Field label="Applies to">
          <select value={d.kind} onChange={(e) => set({ kind: e.target.value as RuleKind })} className={inputClass} disabled={!!d.id}>
            {(Object.keys(KIND_LABEL) as RuleKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Pays">
          <select value={d.mode} onChange={(e) => set({ mode: e.target.value as RuleDraft["mode"] })} className={inputClass}>
            <option value="MULTIPLIER">The rate times…</option>
            <option value="FIXED_RATE">A fixed rate per hour</option>
          </select>
        </Field>
        <Field label={d.mode === "MULTIPLIER" ? "Multiplier" : "₱ per hour"} hint={d.mode === "MULTIPLIER" ? "1.3 is +30%, 2 is double." : undefined}>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={d.value}
            onChange={(e) => set({ value: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Priority" hint="When two rules of the same kind match, the higher number wins.">
          <input type="number" inputMode="numeric" step={1} value={d.priority} onChange={(e) => set({ priority: e.target.value })} className={inputClass} />
        </Field>

        {d.kind === "WEEKDAY" && (
          <>
            <Group label="Days" className="sm:col-span-2">
              <DayChips value={d.weekdays} onChange={(weekdays) => set({ weekdays })} label="Days" />
            </Group>
            <div className="sm:col-span-2">
              <Toggle checked={d.restDay === "yes"} onChange={(v) => set({ restDay: v ? "yes" : "" })} label="Each person's own rest days" hint="Instead of, or as well as, fixed days." />
            </div>
          </>
        )}
        {d.kind === "TIME_OF_DAY" && (
          <>
            <Field label="From">
              <input type="time" value={d.from} onChange={(e) => set({ from: e.target.value })} className={inputClass} />
            </Field>
            <Field label="To" hint="Earlier than From means past midnight.">
              <input type="time" value={d.to} onChange={(e) => set({ to: e.target.value })} className={inputClass} />
            </Field>
          </>
        )}
        {d.kind === "HOLIDAY" && (
          <>
            <Field label="Holidays">
              <select value={d.holiday} onChange={(e) => set({ holiday: e.target.value as RuleDraft["holiday"] })} className={inputClass}>
                <option value="REGULAR">Regular holidays</option>
                <option value="SPECIAL">Special non-working days</option>
                <option value="ANY">Any holiday</option>
              </select>
            </Field>
            <div className="grid gap-2 sm:col-span-2">
              <Toggle checked={d.restDay === "yes"} onChange={(v) => set({ restDay: v ? "yes" : "" })} label="Only when it falls on the person's rest day" />
              <Toggle checked={d.exclusive} onChange={(exclusive) => set({ exclusive })} label="Use instead of the rest-day rate" hint="Otherwise the two multiply." />
            </div>
          </>
        )}
        {d.kind === "OVERTIME" && (
          <div className="sm:col-span-2">
            <Toggle checked={d.premiumDay} onChange={(premiumDay) => set({ premiumDay })} label="Only on holidays and rest days" />
          </div>
        )}
        {d.kind === "PROPERTY" && (
          <Group label="Units" className="sm:col-span-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Units">
              {properties.map((p) => {
                const on = d.propertyIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ propertyIds: on ? d.propertyIds.filter((x) => x !== p.id) : [...d.propertyIds, p.id] })}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-semibold",
                      on ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white" : "border-[var(--brand-border)] text-[var(--brand-text-muted)]"
                    )}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </Group>
        )}
        <div className="sm:col-span-2">
          <Toggle checked={d.isActive} onChange={(isActive) => set({ isActive })} label="Rule is on" />
        </div>
      </div>
    </Modal>
  );
}

/** Try a shift against the current rules, in the browser, with the same engine payroll uses. */
function PayCalculator({ data }: { data: Setup }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const [date, setDate] = useState(today);
  const [text, setText] = useState("9-5");
  const [breakMin, setBreakMin] = useState("60");
  const [who, setWho] = useState(data.employees.find((e) => e.baseRate > 0)?.id ?? "");
  const [rate, setRate] = useState("100");
  const [payType, setPayType] = useState<PayType>("HOURLY");

  const person = data.employees.find((e) => e.id === who);
  const parsed = parseShift(text);
  const result = useMemo(() => {
    if (!parsed.ok || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const t = shiftTimestamps(date, parsed.start, parsed.end);
    return computePay({
      employee: person
        ? { id: person.id, payType: person.payType, baseRate: person.baseRate, restDays: person.restDays }
        : { id: "x", payType, baseRate: Number(rate) || 0, restDays: [0] },
      entries: [{ id: "calc", start: t.startsAt, end: t.endsAt, breakMinutes: Number(breakMin) || 0 }],
      rules: data.rules,
      holidays: data.holidays,
      settings: { otDailyHours: Number(data.settings.ot_daily_hours), monthlyDivisorDays: data.settings.monthly_divisor_days },
      salaryShare: 0,
    });
  }, [parsed, date, person, payType, rate, breakMin, data]);
  const holiday = data.holidays.find((h) => h.date === date);

  return (
    <Card className="p-4 lg:col-span-2">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-bold">
        <Calculator size={16} /> What does a shift pay?
      </h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Date" hint={holiday ? `${holiday.name} (${holiday.type === "REGULAR" ? "regular" : "special"})` : undefined}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Shift" hint={parsed.ok ? `${parsed.start}–${parsed.end}${parsed.overnight ? " (next day)" : ""}` : parsed.error}>
          <input value={text} onChange={(e) => setText(e.target.value)} className={inputClass} placeholder="9-5" />
        </Field>
        <Field label="Unpaid break (min)">
          <input type="number" inputMode="numeric" min={0} value={breakMin} onChange={(e) => setBreakMin(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Person">
          <select value={who} onChange={(e) => setWho(e.target.value)} className={inputClass}>
            <option value="">Any rate…</option>
            {data.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Field>
        {!person && (
          <Field label="Rate">
            <div className="flex gap-1">
              <input type="number" inputMode="decimal" min={0} value={rate} onChange={(e) => setRate(e.target.value)} className={inputClass} />
              <select value={payType} onChange={(e) => setPayType(e.target.value as PayType)} className={cn(inputClass, "w-auto")} aria-label="Rate per">
                <option value="HOURLY">/h</option>
                <option value="DAILY">/day</option>
                <option value="MONTHLY">/mo</option>
              </select>
            </div>
          </Field>
        )}
      </div>
      {result && (
        <div className="mt-3 rounded-xl bg-[var(--brand-bg)] p-3">
          <ul className="space-y-1 text-sm">
            {result.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>
                  {l.label}
                  {l.minutes > 0 && (
                    <span className="text-[var(--brand-text-muted)]">
                      {" "}
                      · {Math.round((l.minutes / 60) * 100) / 100} h{l.rate !== null ? ` × ${formatPeso(l.rate)}` : ""}
                    </span>
                  )}
                </span>
                <span className="tabular-nums">{formatPeso(l.amount)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-between border-t border-[var(--brand-border)] pt-2 font-bold">
            <span>
              {result.hours.worked} h worked{result.hours.overtime ? `, ${result.hours.overtime} h overtime` : ""}
              {result.hours.night ? `, ${result.hours.night} h night` : ""}
            </span>
            <span className="tabular-nums">{formatPeso(result.gross)}</span>
          </div>
          {person?.payType === "MONTHLY" && (
            <p className="mt-1 text-xs text-[var(--brand-text-muted)]">Salary is paid per period; this shows only the premiums on top.</p>
          )}
        </div>
      )}
    </Card>
  );
}

/* ── Holidays and leave types ──────────────────────────────────── */

function CalendarTab({ data, save, onError }: { data: Setup; save: Save; onError: (m: string) => void }) {
  const thisYear = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [h, setH] = useState({ date: "", name: "", type: "SPECIAL" as Holiday["type"] });
  const [lt, setLt] = useState<Partial<LeaveType> | null>(null);
  const list = data.holidays.filter((x) => x.date.startsWith(String(year)));

  const run = async (json: Record<string, unknown>, message: string) => {
    try {
      await save(json, message);
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't save.");
      return false;
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[3fr_2fr]">
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Holidays</h3>
          <div className="flex items-center gap-1">
            {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
              <button
                key={y}
                type="button"
                aria-pressed={year === y}
                onClick={() => setYear(y)}
                className={cn(
                  "h-8 rounded-lg px-3 text-xs font-bold",
                  year === y ? "bg-[var(--brand-primary)] text-white" : "text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)]"
                )}
              >
                {y}
              </button>
            ))}
          </div>
        </div>
        {list.length === 0 ? (
          <EmptyState title={`No holidays for ${year}`}>
            <Btn size="sm" onClick={() => run({ kind: "holidays_seed", year }, `Philippine holidays for ${year} added.`)}>
              Add the Philippine holidays for {year}
            </Btn>
          </EmptyState>
        ) : (
          <ul className="mb-3 divide-y divide-[var(--brand-border)]">
            {list.map((x) => (
              <li key={x.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="w-24 shrink-0 tabular-nums text-[var(--brand-text-muted)] sm:w-28">
                  {new Date(`${x.date}T00:00:00+08:00`).toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric", timeZone: "Asia/Manila" })}
                </span>
                <span className="min-w-0 flex-1 font-semibold">{x.name}</span>
                <Pill tone={x.type === "REGULAR" ? "teal" : "violet"}>{x.type === "REGULAR" ? "Regular" : "Special"}</Pill>
                <Btn size="sm" variant="danger" aria-label={`Delete ${x.name}`} onClick={() => run({ kind: "holiday_delete", id: x.id }, `${x.name} removed.`)}>
                  <Trash2 size={14} />
                </Btn>
              </li>
            ))}
          </ul>
        )}
        <p className="mb-2 text-xs text-[var(--brand-text-muted)]">
          Eid&apos;l Fitr, Eid&apos;l Adha, Chinese New Year and other proclaimed days change every year: add them when they&apos;re announced.
        </p>
        <div className="grid gap-2 sm:grid-cols-[auto_1fr_auto_auto]">
          <input type="date" value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} className={inputClass} aria-label="Holiday date" />
          <input value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} className={inputClass} placeholder="Name" aria-label="Holiday name" maxLength={100} />
          <select value={h.type} onChange={(e) => setH({ ...h, type: e.target.value as Holiday["type"] })} className={inputClass} aria-label="Holiday type">
            <option value="REGULAR">Regular</option>
            <option value="SPECIAL">Special</option>
          </select>
          <Btn
            disabled={!h.date || !h.name.trim()}
            onClick={async () => {
              if (await run({ kind: "holiday", ...h }, `${h.name.trim()} added.`)) setH({ date: "", name: "", type: "SPECIAL" });
            }}
          >
            <Plus size={16} /> Add
          </Btn>
        </div>
      </Card>

      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Leave types</h3>
          <Btn size="sm" onClick={() => setLt({ name: "", paid: true, countsAgainstAllowance: true, isActive: true })}>
            <Plus size={14} /> Add
          </Btn>
        </div>
        <ul className="divide-y divide-[var(--brand-border)]">
          {data.leaveTypes.map((t) => (
            <li key={t.id} className={cn("flex items-center gap-2 py-2 text-sm", !t.isActive && "opacity-60")}>
              <span className="min-w-0 flex-1 font-semibold">{t.name}</span>
              <Pill tone={(t.paid ? "green" : "gray") as PillTone}>{t.paid ? "Paid" : "Unpaid"}</Pill>
              {!t.countsAgainstAllowance && <Pill>No allowance</Pill>}
              <Btn size="sm" aria-label={`Edit ${t.name}`} onClick={() => setLt(t)}>
                <Pencil size={14} />
              </Btn>
            </li>
          ))}
        </ul>
      </Card>

      {lt && (
        <Modal
          title={lt.id ? "Edit leave type" : "Add leave type"}
          onClose={() => setLt(null)}
          footer={
            <>
              <Btn variant="ghost" onClick={() => setLt(null)}>
                Cancel
              </Btn>
              <Btn
                variant="primary"
                disabled={!lt.name?.trim()}
                onClick={async () => {
                  if (await run({ kind: "leave_type", ...lt }, `${lt.name?.trim()} saved.`)) setLt(null);
                }}
              >
                Save
              </Btn>
            </>
          }
        >
          <div className="grid gap-3">
            <Field label="Name">
              <input value={lt.name ?? ""} onChange={(e) => setLt({ ...lt, name: e.target.value })} className={inputClass} maxLength={60} placeholder="e.g. Bereavement" />
            </Field>
            <Toggle checked={lt.paid !== false} onChange={(paid) => setLt({ ...lt, paid })} label="Paid" hint="Paid leave goes into payroll at the person's base rate." />
            <Toggle
              checked={lt.countsAgainstAllowance !== false}
              onChange={(countsAgainstAllowance) => setLt({ ...lt, countsAgainstAllowance })}
              label="Uses up the yearly allowance"
            />
            <Toggle checked={lt.isActive !== false} onChange={(isActive) => setLt({ ...lt, isActive })} label="Staff can request it" />
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ── Settings ──────────────────────────────────────────────────── */

function SettingsTab({ data, save, onError }: { data: Setup; save: Save; onError: (m: string) => void }) {
  const s = data.settings;
  const initial = useMemo(
    () => ({
      requireShiftAcceptance: s.require_shift_acceptance,
      allowSelfTimesheets: s.allow_self_timesheets,
      allowAutoSwaps: s.allow_auto_swaps,
      kioskPhoto: s.kiosk_photo,
      lateGraceMinutes: String(s.late_grace_minutes),
      otDailyHours: String(Number(s.ot_daily_hours)),
      dailyHourCap: String(Number(s.daily_hour_cap)),
      weeklyHourCap: String(Number(s.weekly_hour_cap)),
      minRestHours: String(Number(s.min_rest_hours)),
      monthlyDivisorDays: String(s.monthly_divisor_days),
      autoClockoutTime: s.auto_clockout_time?.slice(0, 5) ?? "",
      leaveVisibility: s.leave_visibility,
      payPeriod: s.pay_period,
      ipAllowlist: (s.ip_allowlist ?? []).join("\n"),
      geofence: (s.geofence ?? []).map(
        (g, i): FenceDraft => ({ key: i, propertyId: g.propertyId ?? "", lat: String(g.lat), lng: String(g.lng), radiusM: String(g.radius_m) })
      ),
    }),
    [s]
  );
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await save(
        {
          kind: "settings",
          ...f,
          ipAllowlist: f.ipAllowlist
            .split(/[\s,]+/)
            .map((x) => x.trim())
            .filter(Boolean),
          geofence: f.geofence.map((g) => ({ propertyId: g.propertyId || null, lat: g.lat, lng: g.lng, radiusM: g.radiusM })),
        },
        "Settings saved."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setBusy(false);
  }

  const num = (key: keyof typeof f, label: string, hint?: string, step = "1") => (
    <Field label={label} hint={hint}>
      <input type="number" inputMode="decimal" step={step} value={f[key] as string} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} />
    </Field>
  );

  return (
    <>
      <ErrorBanner message={error} onClose={() => setError("")} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="grid content-start gap-3 p-4">
          <h3 className="text-sm font-bold">Schedule</h3>
          <Toggle checked={f.requireShiftAcceptance} onChange={(v) => set({ requireShiftAcceptance: v })} label="Staff must accept their shifts" />
          <Toggle
            checked={f.allowAutoSwaps}
            onChange={(v) => set({ allowAutoSwaps: v })}
            label="Swaps apply without approval"
            hint="When both people agree and neither has a clash that day."
          />
          <div className="grid gap-3 sm:grid-cols-3">
            {num("dailyHourCap", "Max hours a day", undefined, "0.5")}
            {num("weeklyHourCap", "Max hours a week", undefined, "0.5")}
            {num("minRestHours", "Rest between shifts (h)", undefined, "0.5")}
          </div>
          <Field label="Who sees others' leave">
            <select value={f.leaveVisibility} onChange={(e) => set({ leaveVisibility: e.target.value as typeof f.leaveVisibility })} className={inputClass}>
              <option value="OWN">Only their own</option>
              <option value="APPROVED">Approved leave of everyone</option>
              <option value="ALL">Approved and pending leave of everyone</option>
            </select>
          </Field>
        </Card>
        <Card className="grid content-start gap-3 p-4">
          <h3 className="text-sm font-bold">Time clock</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("lateGraceMinutes", "Late after (minutes)", "Clocking in this long after the start counts as late.")}
            <Field label="Auto clock-out at" hint="For people who forget. Blank: off.">
              <input type="time" value={f.autoClockoutTime} onChange={(e) => set({ autoClockoutTime: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <Toggle checked={f.allowSelfTimesheets} onChange={(v) => set({ allowSelfTimesheets: v })} label="Staff can add their own timesheet entries" hint="They still need approval." />
          <Toggle checked={f.kioskPhoto} onChange={(v) => set({ kioskPhoto: v })} label="Kiosk takes a photo at each punch" />
          <Field label="Allowed networks (optional)" hint="Clock-ins only from these IP addresses, one per line. Blank: anywhere.">
            <textarea value={f.ipAllowlist} onChange={(e) => set({ ipAllowlist: e.target.value })} className={cn(inputClass, "h-20 py-2")} placeholder="203.0.113.7" />
          </Field>
          <FenceEditor value={f.geofence} onChange={(geofence) => set({ geofence })} properties={data.properties} />
        </Card>
        <KioskCard kiosks={data.kiosks ?? []} save={save} onError={onError} />
        <Card className="grid gap-3 p-4 lg:col-span-2">
          <h3 className="text-sm font-bold">Pay</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Pay period">
              <select value={f.payPeriod} onChange={(e) => set({ payPeriod: e.target.value as typeof f.payPeriod })} className={inputClass}>
                <option value="SEMI_MONTHLY">Twice a month (1st–15th, 16th–end)</option>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>
            </Field>
            {num("otDailyHours", "Overtime after (hours a day)", undefined, "0.5")}
            {num("monthlyDivisorDays", "Working days a year", "Turns a monthly salary into an hourly rate (261 for a 5-day week, 313 for 6 days).")}
          </div>
        </Card>
      </div>
      <div className="sticky bottom-3 z-10 mt-3 flex items-center justify-end gap-2 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-3 shadow-[var(--shadow)]">
        <span className="mr-auto text-sm text-[var(--brand-text-muted)]">{dirty ? "Unsaved changes" : "All saved"}</span>
        <Btn disabled={!dirty || busy} onClick={() => setF(initial)}>
          Undo
        </Btn>
        <Btn variant="primary" disabled={!dirty || busy} onClick={submit}>
          {busy ? "Saving…" : "Save settings"}
        </Btn>
      </div>
    </>
  );
}

function FenceEditor({ value, onChange, properties }: { value: FenceDraft[]; onChange: (v: FenceDraft[]) => void; properties: { id: string; name: string }[] }) {
  const [locating, setLocating] = useState<number | null>(null);
  const [hint, setHint] = useState("");
  const update = (key: number, patch: Partial<FenceDraft>) => onChange(value.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  const nextKey = () => Math.max(0, ...value.map((g) => g.key + 1));

  function here(key: number) {
    if (!navigator.geolocation) {
      setHint("This browser can't share its location. Type the coordinates instead.");
      return;
    }
    setLocating(key);
    setHint("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        update(key, { lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) });
        setLocating(null);
      },
      () => {
        setHint("Couldn't get your location. Allow location access, or type the coordinates (from Google Maps: right-click the place).");
        setLocating(null);
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-semibold">Allowed areas (optional)</legend>
      <p className="text-xs text-[var(--brand-text-muted)]">
        Web clock-ins only within these areas. A shift at a unit with its own area must be clocked there. None: anywhere. The kiosk tablet doesn&apos;t need one.
      </p>
      {value.map((g, i) => (
        <div key={g.key} className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--brand-border)] p-3 sm:grid-cols-[1fr_1fr_0.7fr_auto]" role="group" aria-label={`Allowed area ${i + 1}`}>
          <Field label="Unit" className="col-span-2 sm:col-span-4">
            <select value={g.propertyId} onChange={(e) => update(g.key, { propertyId: e.target.value })} className={inputClass}>
              <option value="">Any shift</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Latitude">
            <input inputMode="decimal" value={g.lat} onChange={(e) => update(g.key, { lat: e.target.value })} className={inputClass} placeholder="14.5649" />
          </Field>
          <Field label="Longitude">
            <input inputMode="decimal" value={g.lng} onChange={(e) => update(g.key, { lng: e.target.value })} className={inputClass} placeholder="121.0365" />
          </Field>
          <Field label="Radius (m)">
            <input type="number" min={25} max={5000} step={25} value={g.radiusM} onChange={(e) => update(g.key, { radiusM: e.target.value })} className={inputClass} />
          </Field>
          <div className="col-span-2 flex items-end gap-2 sm:col-span-1">
            <Btn size="sm" type="button" onClick={() => here(g.key)} disabled={locating !== null} aria-label={`Use my location for area ${i + 1}`}>
              <LocateFixed size={14} aria-hidden /> {locating === g.key ? "Locating…" : "Here"}
            </Btn>
            <Btn size="sm" type="button" variant="danger" onClick={() => onChange(value.filter((x) => x.key !== g.key))} aria-label={`Remove area ${i + 1}`}>
              <Trash2 size={14} aria-hidden />
            </Btn>
          </div>
        </div>
      ))}
      {hint && (
        <p className="text-xs text-[var(--danger)]" role="alert">
          {hint}
        </p>
      )}
      <div>
        <Btn size="sm" type="button" onClick={() => onChange([...value, { key: nextKey(), propertyId: "", lat: "", lng: "", radiusM: "150" }])}>
          <Plus size={14} aria-hidden /> Add an area
        </Btn>
      </div>
    </fieldset>
  );
}

function KioskCard({ kiosks, save, onError }: { kiosks: NonNullable<Setup["kiosks"]>; save: Save; onError: (m: string) => void }) {
  const confirm = useConfirm();
  const seen = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "not yet";

  async function revoke(k: { id: string; name: string }) {
    const ok = await confirm({
      title: `Stop using ${k.name} as a kiosk?`,
      body: "It stops working at once. You can set it up again later.",
      confirmLabel: "Stop kiosk",
      danger: true,
    });
    if (!ok) return;
    try {
      await save({ kind: "kiosk_revoke", id: k.id }, `${k.name} is no longer a kiosk.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't stop the kiosk.");
    }
  }

  return (
    <Card className="grid content-start gap-3 p-4">
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <Tablet size={16} aria-hidden /> Kiosk tablets
      </h3>
      <p className="text-sm text-[var(--brand-text-muted)]">
        A shared tablet where staff tap their name and enter their PIN to clock in. To set one up, sign in as yourself on the tablet and open{" "}
        <Link href="/kiosk" className="font-semibold text-[var(--brand-accent)] hover:underline">
          the kiosk page
        </Link>
        . Each person needs a PIN (People tab).
      </p>
      {kiosks.length === 0 ? (
        <p className="text-sm">No kiosk tablets yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--brand-border)] rounded-xl border border-[var(--brand-border)]">
          {kiosks.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>
                <span className="font-bold">{k.name}</span>
                <span className="block text-xs text-[var(--brand-text-muted)]">Last used {seen(k.lastSeenAt)}</span>
              </span>
              <Btn size="sm" variant="danger" onClick={() => revoke(k)}>
                Stop
              </Btn>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
