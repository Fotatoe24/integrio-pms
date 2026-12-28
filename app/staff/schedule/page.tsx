"use client";
// Team schedule (Staffing add-on): a Monday-to-Sunday week, one row per
// person plus open shifts. Owners and people who build the schedule add and
// edit shifts (drafts until published), copy last week and keep templates;
// everyone else sees the published schedule. Owners also see estimated pay.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, LayoutTemplate, Plus, Send } from "lucide-react";
import { useConfirm, useToast } from "@/components/feedback";
import {
  AddonPage,
  Btn,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadError,
  Modal,
  Notice,
  Pill,
  Stat,
  apiJson,
  formatPeso,
  inputClass,
} from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { parseShift, shortClock } from "@/lib/staffing/parseShift";
import { addDays, weekDates, weekStart } from "@/lib/staffing/schedule";

interface Shift {
  id: string;
  employeeId: string | null;
  date: string;
  start: string;
  end: string;
  startsAt: string;
  endsAt: string;
  breakMinutes: number;
  position: string | null;
  propertyId: string | null;
  notes: string | null;
  status: "DRAFT" | "PUBLISHED" | "CANCELLED";
  acceptedAt: string | null;
}
interface Template {
  id: string;
  name: string;
  start: string;
  end: string;
  breakMinutes: number;
  position: string | null;
  propertyId: string | null;
  color: string | null;
}
interface Week {
  from: string;
  to: string;
  canManage: boolean;
  requireAcceptance: boolean;
  myEmployeeId: string | null;
  employees: { id: string; name: string; color: string | null; restDays?: number[] }[];
  properties: { id: string; name: string }[];
  shifts: Shift[];
  hours: Record<string, number>;
  warnings?: Record<string, string[]>;
  templates?: Template[];
  cost?: { byEmployee: Record<string, number>; total: number };
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const OPEN = "__open";

const manilaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
const fmtDay = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", ...opts });
const range = (s: Pick<Shift, "start" | "end">) => `${shortClock(s.start)}–${shortClock(s.end)}`;
const hoursLabel = (h: number) => `${Math.round(h * 100) / 100}h`;

function weekLabel(from: string) {
  // "Jan 4 – 10, 2027", "Jan 26 – Feb 1, 2027" or "Dec 28, 2026 – Jan 3, 2027".
  const to = addDays(from, 6);
  const month = (d: string) => fmtDay(d, { month: "short" });
  const day = (d: string) => Number(d.slice(8, 10));
  const [fy, ty] = [from.slice(0, 4), to.slice(0, 4)];
  if (fy !== ty) return `${month(from)} ${day(from)}, ${fy} – ${month(to)} ${day(to)}, ${ty}`;
  if (from.slice(5, 7) !== to.slice(5, 7)) return `${month(from)} ${day(from)} – ${month(to)} ${day(to)}, ${ty}`;
  return `${month(from)} ${day(from)} – ${day(to)}, ${ty}`;
}

type Editing = { shift: Shift | null; employeeId: string | null; date: string };

export default function SchedulePage() {
  const [from, setFrom] = useState(() => weekStart(manilaToday()));
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(() => {
    apiJson<Week>(`/api/staff/schedule?from=${from}&days=7`).then(
      (d) => {
        setWeek(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, [from]);
  useEffect(load, [load]);

  // The loaded week, or nothing while another one loads.
  const shown = week && week.from === from ? week : null;
  const days = weekDates(from);
  const drafts = shown?.shifts.filter((s) => s.status === "DRAFT").length ?? 0;
  const warnCount = Object.keys(shown?.warnings ?? {}).length;
  const today = manilaToday();

  const rows = useMemo(() => {
    if (!shown) return [];
    const people = shown.employees.map((e) => ({ key: e.id, name: e.name, color: e.color, id: e.id as string | null }));
    const hasOpen = shown.canManage || shown.shifts.some((s) => !s.employeeId);
    return hasOpen ? [{ key: OPEN, name: "Open shifts", color: null, id: null as string | null }, ...people] : people;
  }, [shown]);

  const cell = (employeeId: string | null, date: string) =>
    (shown?.shifts ?? []).filter((s) => s.employeeId === employeeId && s.date === date);

  async function act(json: Record<string, unknown>, done: (r: Record<string, number>) => string) {
    setBusy(true);
    try {
      const r = await apiJson<Record<string, number>>("/api/staff/schedule", { method: "POST", json });
      toast(done(r));
      load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't do that.", { tone: "error" });
    }
    setBusy(false);
  }

  async function publish() {
    const ok = await confirm({
      title: `Publish ${drafts} ${drafts === 1 ? "shift" : "shifts"}?`,
      body: "They go on each person's schedule.",
      confirmLabel: "Publish",
    });
    if (ok) act({ action: "publish", from, to: addDays(from, 6) }, (r) => `Published ${r.published} ${r.published === 1 ? "shift" : "shifts"}.`);
  }

  const actions = shown?.canManage ? (
    <>
      <Btn onClick={() => setTemplatesOpen(true)}>
        <LayoutTemplate size={16} aria-hidden /> Templates
      </Btn>
      <Btn
        disabled={busy}
        onClick={() =>
          act({ action: "copy_week", from: addDays(from, -7), to: from }, (r) =>
            r.copied ? `Copied ${r.copied} ${r.copied === 1 ? "shift" : "shifts"} from last week as drafts.` : "Nothing new to copy from last week."
          )
        }
      >
        <Copy size={16} aria-hidden /> Copy last week
      </Btn>
      <Btn variant="accent" disabled={busy || drafts === 0} onClick={publish}>
        <Send size={16} aria-hidden /> {drafts ? `Publish ${drafts}` : "All published"}
      </Btn>
    </>
  ) : (
    <Link href="/staff/me" className="text-sm font-semibold text-[var(--brand-accent)] hover:underline">
      My schedule →
    </Link>
  );

  return (
    <AddonPage feature="staffing" title="Schedule" subtitle="Who works when, Monday to Sunday. Times are Manila time." actions={actions}>
      <ErrorBanner message={shown ? error : ""} onClose={() => setError("")} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Btn size="sm" aria-label="Previous week" onClick={() => setFrom(addDays(from, -7))}>
          <ChevronLeft size={16} aria-hidden />
        </Btn>
        <Btn size="sm" onClick={() => setFrom(weekStart(manilaToday()))} disabled={from === weekStart(today)}>
          This week
        </Btn>
        <Btn size="sm" aria-label="Next week" onClick={() => setFrom(addDays(from, 7))}>
          <ChevronRight size={16} aria-hidden />
        </Btn>
        <h2 className="ml-1 text-base font-bold" aria-live="polite">
          {weekLabel(from)}
        </h2>
      </div>

      {!shown ? (
        error ? <LoadError what="the schedule" onRetry={load} /> : <SkeletonList rows={6} label="Loading the schedule" />
      ) : (
        <>
          {shown.canManage && (
            <div className={cn("mb-4 grid grid-cols-2 gap-3", shown.cost ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
              <Stat label="Shifts" value={shown.shifts.filter((s) => s.status !== "CANCELLED").length} note={drafts ? `${drafts} not published` : "all published"} />
              <Stat label="Hours" value={hoursLabel(Object.values(shown.hours).reduce((a, b) => a + b, 0))} note="paid, breaks left out" />
              <Stat
                label="Warnings"
                value={warnCount}
                note={warnCount ? "shifts break a rule" : "no rules broken"}
                tone={warnCount ? "var(--amber)" : "var(--green)"}
              />
              {shown.cost && <Stat label="Estimated pay" value={formatPeso(shown.cost.total)} note="from your pay rules" />}
            </div>
          )}
          {shown.canManage && drafts > 0 && (
            <Notice tone="info" role="none">
              Drafts (dashed) are only visible to you and other schedulers until you publish them.
            </Notice>
          )}

          {shown.employees.length === 0 ? (
            <Card>
              <EmptyState icon={<Plus size={20} />} title="No one on the staff list yet">
                <p>Invite your team, or add people in Staff setup.</p>
              </EmptyState>
            </Card>
          ) : (
            <>
              {/* Desktop: the week grid. */}
              <div className="hidden overflow-x-auto rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] md:block">
                <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
                  <caption className="sr-only">Schedule for {weekLabel(from)}</caption>
                  <thead>
                    <tr className="border-b border-[var(--brand-border)]">
                      <th scope="col" className="w-44 px-3 py-2 text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                        Person
                      </th>
                      {days.map((d, i) => (
                        <th
                          key={d}
                          scope="col"
                          className={cn("px-2 py-2 text-left text-xs font-bold", d === today ? "text-[var(--brand-accent)]" : "text-[var(--brand-text-muted)]")}
                        >
                          {DAY_NAMES[i]} <span className="font-semibold">{fmtDay(d, { day: "numeric" })}</span>
                          {d === today && <span className="sr-only"> (today)</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.key} className="border-b border-[var(--brand-border)] last:border-0 align-top">
                        <th scope="row" className="px-3 py-2 text-left font-semibold">
                          <span className="flex items-center gap-2">
                            {r.id && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: r.color || "var(--brand-accent)" }} />}
                            <span className={cn("truncate", !r.id && "text-[var(--brand-text-muted)]")}>{r.name}</span>
                          </span>
                          {r.id && (
                            <span className="mt-0.5 block text-xs font-normal text-[var(--brand-text-muted)]">
                              {hoursLabel(shown.hours[r.id] ?? 0)}
                              {shown.cost?.byEmployee[r.id] !== undefined && ` · ${formatPeso(shown.cost.byEmployee[r.id])}`}
                            </span>
                          )}
                        </th>
                        {days.map((d) => (
                          <td key={d} className={cn("px-1.5 py-1.5", d === today && "bg-[var(--brand-accent)]/5")}>
                            <div className="flex flex-col gap-1">
                              {cell(r.id, d).map((s) => (
                                <ShiftChip key={s.id} shift={s} week={shown} onOpen={() => setEditing({ shift: s, employeeId: s.employeeId, date: s.date })} />
                              ))}
                              {shown.canManage && (
                                <button
                                  type="button"
                                  onClick={() => setEditing({ shift: null, employeeId: r.id, date: d })}
                                  className="grid h-7 place-items-center rounded-lg border border-dashed border-transparent text-[var(--brand-text-muted)] hover:border-[var(--line-2)] hover:text-[var(--brand-accent)] focus-visible:border-[var(--brand-accent)]"
                                  aria-label={`Add a shift for ${r.name} on ${fmtDay(d, { weekday: "long", month: "short", day: "numeric" })}`}
                                >
                                  <Plus size={14} aria-hidden />
                                </button>
                              )}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Phone: the week as a list, day by day. */}
              <div className="space-y-3 md:hidden">
                {days.map((d, i) => {
                  const list = (shown.shifts ?? []).filter((s) => s.date === d);
                  return (
                    <Card key={d} className="p-4">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <h3 className={cn("text-sm font-bold", d === today && "text-[var(--brand-accent)]")}>
                          {DAY_NAMES[i]}, {fmtDay(d, { month: "short", day: "numeric" })}
                          {d === today && " · Today"}
                        </h3>
                        {shown.canManage && (
                          <Btn size="sm" onClick={() => setEditing({ shift: null, employeeId: null, date: d })} aria-label={`Add a shift on ${fmtDay(d, { weekday: "long", month: "short", day: "numeric" })}`}>
                            <Plus size={14} aria-hidden /> Add
                          </Btn>
                        )}
                      </div>
                      {list.length === 0 ? (
                        <p className="text-sm text-[var(--brand-text-muted)]">No shifts.</p>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {list.map((s) => (
                            <ShiftChip key={s.id} shift={s} week={shown} withName onOpen={() => setEditing({ shift: s, employeeId: s.employeeId, date: s.date })} />
                          ))}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {editing && shown && (
        <ShiftDialog
          week={shown}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            toast(msg);
            load();
          }}
        />
      )}
      {templatesOpen && shown?.canManage && <TemplatesDialog week={shown} onClose={() => setTemplatesOpen(false)} onChanged={load} />}
    </AddonPage>
  );
}

function ShiftChip({ shift: s, week, withName, onOpen }: { shift: Shift; week: Week; withName?: boolean; onOpen: () => void }) {
  const warnings = week.warnings?.[s.id] ?? [];
  const person = s.employeeId ? week.employees.find((e) => e.id === s.employeeId)?.name ?? "Someone" : "Open shift";
  const unit = week.properties.find((p) => p.id === s.propertyId)?.name;
  const label = [
    withName ? person : null,
    range(s),
    s.position,
    unit,
    s.status === "DRAFT" ? "draft" : s.status === "CANCELLED" ? "cancelled" : null,
    warnings.length ? `warning: ${warnings.join(" ")}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      title={warnings.join("\n") || undefined}
      className={cn(
        "w-full rounded-lg border px-2 py-1 text-left text-xs leading-snug transition-colors hover:border-[var(--brand-accent)]",
        s.status === "DRAFT" ? "border-dashed border-[var(--line-2)] bg-transparent" : "border-transparent bg-[var(--brand-accent)]/12",
        s.status === "CANCELLED" && "bg-[var(--bg-2)] text-[var(--brand-text-muted)] line-through",
        warnings.length && "border-[var(--amber)]"
      )}
    >
      {withName && <span className="block font-bold">{person}</span>}
      <span className="flex items-center gap-1 font-bold">
        {warnings.length > 0 && <AlertTriangle size={12} className="shrink-0 text-[var(--amber)]" aria-hidden />}
        {range(s)}
      </span>
      {(s.position || unit) && <span className="block truncate text-[var(--brand-text-muted)]">{[s.position, unit].filter(Boolean).join(" · ")}</span>}
      {s.status === "DRAFT" && <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Draft</span>}
    </button>
  );
}

function ShiftDialog({ week, editing, onClose, onSaved }: { week: Week; editing: Editing; onClose: () => void; onSaved: (msg: string) => void }) {
  const s = editing.shift;
  const readOnly = !week.canManage;
  const [employeeId, setEmployeeId] = useState(editing.employeeId ?? "");
  const [date, setDate] = useState(editing.date);
  const [times, setTimes] = useState(s ? `${s.start}-${s.end}` : "");
  const [breakMinutes, setBreakMinutes] = useState(String(s?.breakMinutes ?? 0));
  const [position, setPosition] = useState(s?.position ?? "");
  const [propertyId, setPropertyId] = useState(s?.propertyId ?? "");
  const [notes, setNotes] = useState(s?.notes ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();

  const parsed = times.trim() ? parseShift(times) : null;
  const warnings = s ? week.warnings?.[s.id] ?? [] : [];
  const person = (id: string | null) => (id ? week.employees.find((e) => e.id === id)?.name ?? "Someone" : "Open shift");

  function applyTemplate(t: Template) {
    setTimes(`${t.start}-${t.end}`);
    setBreakMinutes(String(t.breakMinutes));
    if (t.position) setPosition(t.position);
    if (t.propertyId) setPropertyId(t.propertyId);
  }

  async function save(extra: Record<string, unknown> = {}) {
    if (!parsed?.ok) {
      setError(parsed ? parsed.error : "Type the times, like 9-5.");
      return;
    }
    setSaving(true);
    setError("");
    const json = {
      employeeId: employeeId || null,
      date,
      start: parsed.start,
      end: parsed.end,
      breakMinutes: Number(breakMinutes) || 0,
      position,
      propertyId: propertyId || null,
      notes,
      ...extra,
    };
    try {
      if (s) await apiJson("/api/staff/schedule", { method: "PATCH", json: { id: s.id, ...json } });
      else await apiJson("/api/staff/schedule", { method: "POST", json: { action: "create", ...json } });
      onSaved(s ? "Shift saved." : "Shift added as a draft.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the shift.");
      setSaving(false);
    }
  }

  async function remove() {
    if (!s) return;
    const published = s.status === "PUBLISHED";
    const ok = await confirm({
      title: published ? `Cancel ${person(s.employeeId)}'s shift?` : "Delete this draft?",
      body: published ? "It stays on their schedule, marked cancelled." : undefined,
      confirmLabel: published ? "Cancel shift" : "Delete draft",
      cancelLabel: "Keep it",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await apiJson(`/api/staff/schedule?id=${encodeURIComponent(s.id)}`, { method: "DELETE" });
      onSaved(published ? "Shift cancelled." : "Draft deleted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove the shift.");
      setSaving(false);
    }
  }

  if (readOnly && s) {
    const unit = week.properties.find((p) => p.id === s.propertyId)?.name;
    return (
      <Modal title={`${person(s.employeeId)} · ${fmtDay(s.date, { weekday: "long", month: "short", day: "numeric" })}`} onClose={onClose} footer={<Btn onClick={onClose}>Close</Btn>}>
        <p className="text-lg font-bold">{range(s)}</p>
        {s.breakMinutes > 0 && <p className="text-sm text-[var(--brand-text-muted)]">{s.breakMinutes}-minute break</p>}
        {(s.position || unit) && <p className="mt-2 text-sm">{[s.position, unit].filter(Boolean).join(" · ")}</p>}
        {s.notes && <p className="mt-2 text-sm text-[var(--brand-text-muted)]">{s.notes}</p>}
        {s.status === "CANCELLED" && (
          <p className="mt-3">
            <Pill tone="gray">Cancelled</Pill>
          </p>
        )}
      </Modal>
    );
  }

  const cancelled = s?.status === "CANCELLED";
  return (
    <Modal
      title={s ? (cancelled ? "Cancelled shift" : "Edit shift") : "Add a shift"}
      onClose={onClose}
      error={error}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {s && !cancelled && (
            <Btn variant="danger" disabled={saving} onClick={remove} className="sm:mr-auto">
              {s.status === "PUBLISHED" ? "Cancel shift" : "Delete draft"}
            </Btn>
          )}
          <Btn onClick={onClose} className={cn(!s || cancelled ? "sm:ml-auto" : "")}>
            Close
          </Btn>
          {cancelled ? (
            <Btn variant="accent" disabled={saving} onClick={() => save({ status: "DRAFT" })}>
              Restore as draft
            </Btn>
          ) : (
            <Btn variant="accent" disabled={saving || !parsed?.ok} onClick={() => save()}>
              {saving ? "Saving…" : s ? "Save" : "Add shift"}
            </Btn>
          )}
        </div>
      }
    >
      {warnings.length > 0 && (
        <Notice tone="warn" role="none">
          <ul className="list-disc pl-5">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Notice>
      )}
      {s?.status === "PUBLISHED" && week.requireAcceptance && (
        <p className="mb-3 text-sm">{s.acceptedAt ? <Pill tone="green">Accepted</Pill> : <Pill tone="amber">Not accepted yet</Pill>}</p>
      )}
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!cancelled) save();
        }}
      >
        <Field label="Person">
          <select className={inputClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} disabled={cancelled}>
            <option value="">Open shift (anyone)</option>
            {week.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Date">
          <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} required disabled={cancelled} />
        </Field>
        <Field
          label="Times"
          className="sm:col-span-2"
          hint={
            parsed ? (
              parsed.ok ? (
                <span>
                  {shortClock(parsed.start)} to {shortClock(parsed.end)}
                  {parsed.overnight ? " the next day" : ""} · {Math.round((parsed.minutes / 60) * 100) / 100} hours
                </span>
              ) : (
                <span className="text-[var(--danger)]">{parsed.error}</span>
              )
            ) : (
              "Like 9-5, 9:30am-6pm or 22:00-06:00."
            )
          }
        >
          <input className={inputClass} value={times} onChange={(e) => setTimes(e.target.value)} placeholder="9-5" autoFocus={!s} disabled={cancelled} aria-invalid={parsed ? !parsed.ok : undefined} />
        </Field>
        {!cancelled && (week.templates?.length ?? 0) > 0 && (
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Templates</p>
            <div className="flex flex-wrap gap-2">
              {week.templates!.map((t) => (
                <Btn key={t.id} size="sm" type="button" onClick={() => applyTemplate(t)}>
                  {t.name} · {shortClock(t.start)}–{shortClock(t.end)}
                </Btn>
              ))}
            </div>
          </div>
        )}
        <Field label="Unpaid break (minutes)">
          <input type="number" min={0} max={480} step={5} className={inputClass} value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} disabled={cancelled} />
        </Field>
        <Field label="Position">
          <input className={inputClass} value={position} onChange={(e) => setPosition(e.target.value)} placeholder="Front desk, cleaning…" maxLength={60} disabled={cancelled} />
        </Field>
        <Field label="Unit">
          <select className={inputClass} value={propertyId} onChange={(e) => setPropertyId(e.target.value)} disabled={cancelled}>
            <option value="">Any</option>
            {week.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notes">
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} disabled={cancelled} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function TemplatesDialog({ week, onClose, onChanged }: { week: Week; onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [times, setTimes] = useState("");
  const [breakMinutes, setBreakMinutes] = useState("0");
  const [position, setPosition] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();
  const parsed = times.trim() ? parseShift(times) : null;

  async function add() {
    setSaving(true);
    setError("");
    try {
      await apiJson("/api/staff/schedule", { method: "POST", json: { action: "template_save", name, text: times, breakMinutes: Number(breakMinutes) || 0, position } });
      setName("");
      setTimes("");
      setBreakMinutes("0");
      setPosition("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the template.");
    }
    setSaving(false);
  }

  async function remove(t: Template) {
    if (!(await confirm({ title: `Delete the ${t.name} template?`, body: "Shifts made from it stay as they are.", confirmLabel: "Delete template", danger: true }))) return;
    try {
      await apiJson("/api/staff/schedule", { method: "POST", json: { action: "template_delete", id: t.id } });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete the template.");
    }
  }

  return (
    <Modal title="Shift templates" onClose={onClose} error={error} footer={<Btn onClick={onClose}>Done</Btn>}>
      <p className="mb-3 text-sm text-[var(--brand-text-muted)]">Saved shifts you use often. Pick one when adding a shift to fill in its times.</p>
      {(week.templates ?? []).length === 0 ? (
        <p className="mb-4 text-sm">No templates yet.</p>
      ) : (
        <ul className="mb-4 divide-y divide-[var(--brand-border)] rounded-xl border border-[var(--brand-border)]">
          {week.templates!.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>
                <span className="font-bold">{t.name}</span> · {shortClock(t.start)}–{shortClock(t.end)}
                {t.breakMinutes ? ` · ${t.breakMinutes}m break` : ""}
                {t.position ? ` · ${t.position}` : ""}
              </span>
              <Btn size="sm" variant="danger" onClick={() => remove(t)} aria-label={`Delete the ${t.name} template`}>
                Delete
              </Btn>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Field label="Name">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Morning" maxLength={60} required />
        </Field>
        <Field label="Times" hint={parsed && !parsed.ok ? <span className="text-[var(--danger)]">{parsed.error}</span> : "Like 6-2 or 22:00-06:00."}>
          <input className={inputClass} value={times} onChange={(e) => setTimes(e.target.value)} placeholder="6-2" required />
        </Field>
        <Field label="Unpaid break (minutes)">
          <input type="number" min={0} max={480} step={5} className={inputClass} value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} />
        </Field>
        <Field label="Position">
          <input className={inputClass} value={position} onChange={(e) => setPosition(e.target.value)} maxLength={60} />
        </Field>
        <div className="sm:col-span-2">
          <Btn variant="accent" type="submit" disabled={saving || !name.trim() || !parsed?.ok}>
            <Plus size={16} aria-hidden /> Add template
          </Btn>
        </div>
      </form>
    </Modal>
  );
}
