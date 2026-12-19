"use client";
// Banquets: events at the account's venues, their payments and balances.
// Owners also manage venues here. The server enforces the double-booking
// rule; this page shows its errors and warnings.
import { useConfirm } from "@/components/feedback";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, MapPin, PartyPopper, Pencil, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { isOwnerRole } from "@/lib/roles";
import { useCurrentUser } from "@/lib/session";
import { useAccountSettings } from "@/lib/features";
import {
  AddonPage,
  apiJson,
  Btn,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  formatPeso,
  inputClass,
  methodLabel,
  Modal,
  PAYMENT_METHODS,
  Pill,
  Stat,
} from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";

/* ── Types ─────────────────────────────────────────────────────── */

interface Venue {
  id: string;
  name: string;
  capacity: number | null;
  base_rate: number | null;
  notes: string | null;
  is_active: boolean;
}
interface Payment {
  id: string;
  kind: "DEPOSIT" | "PAYMENT" | "REFUND";
  amount: number;
  method: string | null;
  receiver_id: string | null;
  paid_on: string;
  notes: string | null;
}
type Status = "INQUIRY" | "CONFIRMED" | "COMPLETED" | "CANCELLED";
interface BanquetEvent {
  id: string;
  venue_id: string;
  client_name: string;
  contact_no: string | null;
  event_type: string | null;
  event_date: string;
  start_time: string;
  end_time: string;
  pax: number | null;
  package_details: string | null;
  total_fee: number;
  status: Status;
  notes: string | null;
  created_by_name: string | null;
  payments: Payment[];
  paid: number;
  balance: number;
}
interface BanquetData {
  today: string;
  venues: Venue[];
  events: BanquetEvent[];
  receivers: { id: string; name: string }[];
  stats: {
    upcomingConfirmed: number;
    eventsThisMonth: number;
    revenueThisMonth: number;
    balancesDue: { amount: number; count: number };
  };
}

const EVENT_TYPES = ["Birthday", "Wedding", "Debut", "Christening", "Corporate", "Reunion", "Other"];
const STATUSES: { value: Status; label: string; tone: "blue" | "accent" | "green" | "danger" }[] = [
  { value: "INQUIRY", label: "Inquiry", tone: "blue" },
  { value: "CONFIRMED", label: "Confirmed", tone: "accent" },
  { value: "COMPLETED", label: "Completed", tone: "green" },
  { value: "CANCELLED", label: "Cancelled", tone: "danger" },
];
const statusOf = (s: Status) => STATUSES.find((x) => x.value === s)!;
const KINDS = [
  { value: "DEPOSIT", label: "Deposit" },
  { value: "PAYMENT", label: "Payment" },
  { value: "REFUND", label: "Refund" },
] as const;

function fmtDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}
function fmtTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
}

type EventDraft = {
  id?: string;
  venueId: string;
  clientName: string;
  contactNo: string;
  eventType: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  pax: string;
  packageDetails: string;
  totalFee: string;
  status: Status;
  notes: string;
};

/* ── Page ──────────────────────────────────────────────────────── */

export default function BanquetsPage() {
  const ask = useConfirm();
  const { banquetEnabled } = useAccountSettings();
  const user = useCurrentUser();
  const isOwner = isOwnerRole(user?.role);

  const [tab, setTab] = useState<"events" | "venues">("events");
  const [data, setData] = useState<BanquetData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [scope, setScope] = useState<"upcoming" | "past" | "all">("upcoming");
  const [venueFilter, setVenueFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = "Banquets";
    // Opened from an event on the calendar: /banquets?event=<id>.
    const url = new URL(window.location.href);
    const linked = url.searchParams.get("event");
    if (linked) {
      url.searchParams.delete("event");
      window.history.replaceState(null, "", url.pathname + url.search);
      queueMicrotask(() => {
        setScope("all");
        setViewId(linked);
      });
    }
  }, []);

  const load = useCallback(() => {
    const params = new URLSearchParams({ scope });
    if (venueFilter) params.set("venueId", venueFilter);
    if (statusFilter) params.set("status", statusFilter);
    apiJson<BanquetData>(`/api/banquets?${params}`).then(setData, (e) => setError(e.message));
  }, [scope, venueFilter, statusFilter]);

  useEffect(() => {
    if (banquetEnabled) load();
  }, [banquetEnabled, load]);

  const venueById = useMemo(() => new Map((data?.venues ?? []).map((v) => [v.id, v])), [data]);
  const viewing = data?.events.find((e) => e.id === viewId) ?? null;

  function newEvent() {
    const first = data?.venues.find((v) => v.is_active);
    setDraft({
      venueId: first?.id ?? "",
      clientName: "",
      contactNo: "",
      eventType: "Birthday",
      eventDate: data?.today ?? "",
      startTime: "10:00",
      endTime: "14:00",
      pax: "",
      packageDetails: "",
      totalFee: first?.base_rate != null ? String(first.base_rate) : "",
      status: "INQUIRY",
      notes: "",
    });
  }

  function editEvent(e: BanquetEvent) {
    setViewId(null);
    setDraft({
      id: e.id,
      venueId: e.venue_id,
      clientName: e.client_name,
      contactNo: e.contact_no ?? "",
      eventType: e.event_type ?? "",
      eventDate: e.event_date,
      startTime: e.start_time,
      endTime: e.end_time,
      pax: e.pax != null ? String(e.pax) : "",
      packageDetails: e.package_details ?? "",
      totalFee: String(e.total_fee),
      status: e.status,
      notes: e.notes ?? "",
    });
  }

  async function saveEvent(d: EventDraft) {
    setSaving(true);
    setError("");
    try {
      const json = {
        ...(d.id ? { id: d.id } : {}),
        venueId: d.venueId,
        clientName: d.clientName,
        contactNo: d.contactNo,
        eventType: d.eventType,
        eventDate: d.eventDate,
        startTime: d.startTime,
        endTime: d.endTime,
        pax: d.pax,
        packageDetails: d.packageDetails,
        totalFee: d.totalFee === "" ? 0 : d.totalFee,
        status: d.status,
        notes: d.notes,
      };
      const res = await apiJson<{ event: BanquetEvent; warning?: string }>("/api/banquets", {
        method: d.id ? "PATCH" : "POST",
        json,
      });
      setDraft(null);
      setNotice(
        res.warning
          ? { tone: "warn", text: res.warning }
          : { tone: "ok", text: `${d.id ? "Saved" : "Added"} ${res.event.client_name}'s event on ${fmtDate(res.event.event_date)}.` }
      );
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the event.");
    }
    setSaving(false);
  }

  async function setStatus(e: BanquetEvent, status: Status) {
    setSaving(true);
    setError("");
    try {
      const res = await apiJson<{ warning?: string }>("/api/banquets", { method: "PATCH", json: { id: e.id, status } });
      setNotice(res.warning ? { tone: "warn", text: res.warning } : { tone: "ok", text: `${e.client_name}: ${statusOf(status).label.toLowerCase()}.` });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the event.");
    }
    setSaving(false);
  }

  async function deleteEvent(e: BanquetEvent) {
    if (!(await ask({ title: `Delete ${e.client_name}'s event?`, body: `It has ${e.payments.length} payment(s) recorded. This can't be undone.`, confirmLabel: `Delete ${e.client_name}'s event`, danger: true }))) return;
    setSaving(true);
    try {
      await apiJson(`/api/banquets?id=${encodeURIComponent(e.id)}`, { method: "DELETE" });
      setViewId(null);
      setNotice({ tone: "ok", text: `Deleted ${e.client_name}'s event.` });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the event.");
    }
    setSaving(false);
  }

  const stats = data?.stats;
  const activeVenues = (data?.venues ?? []).filter((v) => v.is_active);

  return (
    <AddonPage
      feature="banquet"
      title="Banquets"
      subtitle="Function-room bookings, deposits and balances."
      actions={
        tab === "events" && (
          <Btn variant="primary" onClick={newEvent} disabled={!data || activeVenues.length === 0}>
            <Plus size={16} /> New event
          </Btn>
        )
      }
    >
      <ErrorBanner message={error} onClose={() => setError("")} />
      {notice && (
        <div
          role="status"
          className={cn(
            "mb-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm font-semibold",
            notice.tone === "ok"
              ? "border-[var(--green)]/30 bg-[var(--green)]/10 text-[var(--green)]"
              : "border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]"
          )}
        >
          <span className="flex-1">{notice.text}</span>
          <button type="button" className="text-xs underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Upcoming confirmed" value={stats?.upcomingConfirmed ?? "—"} tone="var(--brand-text)" />
        <Stat label="Events this month" value={stats?.eventsThisMonth ?? "—"} note="Not counting cancelled" tone="var(--brand-text)" />
        <Stat label="Confirmed revenue" value={stats ? formatPeso(stats.revenueThisMonth) : "—"} note="This month" />
        <Stat
          label="Balances due"
          value={stats ? formatPeso(stats.balancesDue.amount) : "—"}
          note={stats ? `${stats.balancesDue.count} confirmed event${stats.balancesDue.count === 1 ? "" : "s"}` : undefined}
          tone="var(--amber)"
        />
      </div>

      {isOwner && (
        <div role="tablist" className="mb-4 inline-flex rounded-xl border border-[var(--line-2)] bg-[var(--brand-surface)] p-1">
          {(["events", "venues"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "rounded-lg px-4 py-1.5 text-sm font-semibold",
                tab === t ? "bg-[var(--brand-accent)] text-white" : "text-[var(--brand-text-muted)]"
              )}
            >
              {t === "events" ? "Events" : "Venues"}
            </button>
          ))}
        </div>
      )}

      {!data ? (
        <SkeletonList rows={4} label="Loading banquets" />
      ) : tab === "venues" && isOwner ? (
        <VenuesPanel venues={data.venues} error={error} onChanged={load} onError={setError} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[var(--line-2)] bg-[var(--brand-surface)] p-1">
              {(["upcoming", "past", "all"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={scope === s}
                  onClick={() => setScope(s)}
                  className={cn(
                    "rounded-lg px-3 py-1 text-xs font-bold capitalize",
                    scope === s ? "bg-[var(--brand-accent)] text-white" : "text-[var(--brand-text-muted)]"
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
            <select
              value={venueFilter}
              onChange={(e) => setVenueFilter(e.target.value)}
              aria-label="Filter by venue"
              className={cn(inputClass, "w-auto py-2")}
            >
              <option value="">All venues</option>
              {data.venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className={cn(inputClass, "w-auto py-2")}
            >
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <Card className="overflow-hidden">
            {data.venues.length === 0 ? (
              <EmptyState icon={<MapPin size={20} />} title="No venues yet">
                {isOwner ? "Add your function rooms in the Venues tab first." : "Ask the owner to add venues first."}
              </EmptyState>
            ) : data.events.length === 0 ? (
              <EmptyState icon={<PartyPopper size={20} />} title={scope === "upcoming" ? "No upcoming events" : "No events found"} />
            ) : (
              <ul className="divide-y divide-[var(--brand-border)]">
                {data.events.map((e) => {
                  const st = statusOf(e.status);
                  return (
                    <li key={e.id}>
                      <button
                        type="button"
                        onClick={() => setViewId(e.id)}
                        className="grid w-full gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-[var(--bg-2)] sm:px-5 md:grid-cols-[150px_minmax(0,1fr)_auto]"
                      >
                        <span>
                          <span className="block text-sm font-bold">{fmtDate(e.event_date)}</span>
                          <span className="block text-xs text-[var(--brand-text-muted)]">
                            {fmtTime(e.start_time)} – {fmtTime(e.end_time)}
                          </span>
                        </span>
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className={cn("truncate font-semibold", e.status === "CANCELLED" && "line-through opacity-70")}>
                              {e.client_name}
                            </span>
                            <Pill tone={st.tone}>{st.label}</Pill>
                          </span>
                          <span className="block truncate text-xs text-[var(--brand-text-muted)]">
                            {venueById.get(e.venue_id)?.name ?? "Venue"}
                            {e.event_type ? ` · ${e.event_type}` : ""}
                            {e.pax ? ` · ${e.pax} pax` : ""}
                          </span>
                        </span>
                        <span className="text-left text-sm md:text-right">
                          <span className="font-bold tabular-nums">{formatPeso(e.total_fee)}</span>
                          <span className="block text-xs text-[var(--brand-text-muted)]">
                            Paid {formatPeso(e.paid)} ·{" "}
                            <span className={cn("font-semibold", e.balance > 0 ? "text-[var(--amber)]" : "text-[var(--green)]")}>
                              {e.balance > 0 ? `${formatPeso(e.balance)} due` : "Fully paid"}
                            </span>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}

      {draft && (
        <EventDialog
          draft={draft}
          venues={data?.venues ?? []}
          saving={saving}
          error={error}
          onClose={() => {
            setDraft(null);
            setError("");
          }}
          onSave={saveEvent}
        />
      )}
      {viewing && data && (
        <EventDetail
          event={viewing}
          venue={venueById.get(viewing.venue_id)}
          receivers={data.receivers}
          today={data.today}
          isOwner={isOwner}
          busy={saving}
          error={error}
          onClose={() => {
            setViewId(null);
            setError("");
          }}
          onEdit={() => editEvent(viewing)}
          onStatus={(s) => setStatus(viewing, s)}
          onDelete={() => deleteEvent(viewing)}
          onChanged={load}
          onError={setError}
        />
      )}
    </AddonPage>
  );
}

/* ── Event form ────────────────────────────────────────────────── */

function EventDialog({
  draft: initial,
  venues,
  saving,
  error,
  onClose,
  onSave,
}: {
  draft: EventDraft;
  venues: Venue[];
  saving: boolean;
  error: string;
  onClose: () => void;
  onSave: (d: EventDraft) => void;
}) {
  const [d, setD] = useState(initial);
  const [feeTouched, setFeeTouched] = useState(!!initial.id);
  const venue = venues.find((v) => v.id === d.venueId);
  // Active venues, plus the event's current one even if it was deactivated since.
  const choices = venues.filter((v) => v.is_active || v.id === initial.venueId);
  const overCapacity = !!venue?.capacity && Number(d.pax) > venue.capacity;
  const timesOk = d.startTime && d.endTime && d.endTime > d.startTime;
  const canSave = d.venueId && d.clientName.trim() && d.eventDate && timesOk;

  function pickVenue(id: string) {
    const v = venues.find((x) => x.id === id);
    setD((cur) => ({
      ...cur,
      venueId: id,
      totalFee: !feeTouched && v?.base_rate != null ? String(v.base_rate) : cur.totalFee,
    }));
  }

  return (
    <Modal
      wide
      title={initial.id ? "Edit event" : "New event"}
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" disabled={!canSave || saving} onClick={() => onSave(d)}>
            {saving ? "Saving…" : initial.id ? "Save changes" : "Add event"}
          </Btn>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Venue">
          <select value={d.venueId} onChange={(e) => pickVenue(e.target.value)} className={inputClass}>
            {choices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
                {v.capacity ? ` (up to ${v.capacity})` : ""}
                {!v.is_active ? " — inactive" : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status" hint="Inquiries don't hold the venue.">
          <select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as Status })} className={inputClass}>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Client name">
          <input
            autoFocus
            maxLength={100}
            value={d.clientName}
            onChange={(e) => setD({ ...d, clientName: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Contact no.">
          <input
            maxLength={40}
            inputMode="tel"
            value={d.contactNo}
            onChange={(e) => setD({ ...d, contactNo: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Event type">
          <select value={d.eventType} onChange={(e) => setD({ ...d, eventType: e.target.value })} className={inputClass}>
            <option value="">—</option>
            {EVENT_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="Date">
          <input type="date" value={d.eventDate} onChange={(e) => setD({ ...d, eventDate: e.target.value })} className={inputClass} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Starts">
            <input type="time" value={d.startTime} onChange={(e) => setD({ ...d, startTime: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Ends">
            <input type="time" value={d.endTime} onChange={(e) => setD({ ...d, endTime: e.target.value })} className={inputClass} />
          </Field>
        </div>
        <Field
          label="Pax"
          hint={
            overCapacity ? (
              <span className="font-semibold text-[var(--amber)]">More than {venue?.name}&apos;s capacity of {venue?.capacity}.</span>
            ) : undefined
          }
        >
          <input
            type="number"
            min={1}
            inputMode="numeric"
            value={d.pax}
            onChange={(e) => setD({ ...d, pax: e.target.value })}
            className={inputClass}
          />
        </Field>
        {!timesOk && (
          <p className="text-xs font-semibold text-[var(--danger)] sm:col-span-2">
            The end time must be after the start time (overnight events aren&apos;t supported yet).
          </p>
        )}
        <Field label="Package / inclusions" className="sm:col-span-2">
          <textarea
            rows={3}
            maxLength={2000}
            value={d.packageDetails}
            onChange={(e) => setD({ ...d, packageDetails: e.target.value })}
            className={inputClass}
            placeholder="Food, setup, decor, sound system…"
          />
        </Field>
        <Field label="Total fee (₱)" hint={venue?.base_rate != null ? `Venue base rate ${formatPeso(venue.base_rate)}` : undefined}>
          <input
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={d.totalFee}
            onChange={(e) => {
              setFeeTouched(true);
              setD({ ...d, totalFee: e.target.value });
            }}
            className={inputClass}
          />
        </Field>
        <Field label="Notes">
          <input maxLength={1000} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} className={inputClass} />
        </Field>
      </div>
    </Modal>
  );
}

/* ── Event detail + payments ───────────────────────────────────── */

function EventDetail({
  event: e,
  venue,
  receivers,
  today,
  isOwner,
  busy,
  error,
  onClose,
  onEdit,
  onStatus,
  onDelete,
  onChanged,
  onError,
}: {
  event: BanquetEvent;
  venue?: Venue;
  receivers: { id: string; name: string }[];
  today: string;
  isOwner: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onEdit: () => void;
  onStatus: (s: Status) => void;
  onDelete: () => void;
  onChanged: () => void;
  onError: (m: string) => void;
}) {
  const ask = useConfirm();
  const [pay, setPay] = useState({ kind: "PAYMENT", amount: "", method: "CASH", receiverId: "", paidOn: today, notes: "" });
  const [saving, setSaving] = useState(false);
  const st = statusOf(e.status);
  const receiverName = (id: string | null) => receivers.find((r) => r.id === id)?.name;

  async function addPayment() {
    setSaving(true);
    onError("");
    try {
      await apiJson("/api/banquets/payments", { method: "POST", json: { eventId: e.id, ...pay } });
      setPay((p) => ({ ...p, amount: "", notes: "" }));
      onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add the payment.");
    }
    setSaving(false);
  }

  async function removePayment(p: Payment) {
    if (!(await ask({ title: `Delete this ${p.kind.toLowerCase()}?`, body: `${formatPeso(p.amount)} will come off the event's payments.`, confirmLabel: `Delete ${formatPeso(p.amount)} ${p.kind.toLowerCase()}`, danger: true }))) return;
    setSaving(true);
    try {
      await apiJson(`/api/banquets/payments?id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
      onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not delete the payment.");
    }
    setSaving(false);
  }

  const next: Status | null = e.status === "INQUIRY" ? "CONFIRMED" : e.status === "CONFIRMED" ? "COMPLETED" : null;

  return (
    <Modal
      wide
      title={e.client_name}
      error={error}
      onClose={onClose}
      footer={
        <>
          {isOwner && (
            <Btn variant="danger" className="mr-auto" disabled={busy} onClick={onDelete}>
              <Trash2 size={15} /> Delete
            </Btn>
          )}
          {e.status !== "CANCELLED" && e.status !== "COMPLETED" && (
            <Btn variant="danger" disabled={busy} onClick={async () => (await ask({ title: `Cancel ${e.client_name}'s event?`, body: "The venue frees up for that date. Payments stay on record.", confirmLabel: "Cancel event", cancelLabel: "Keep event", danger: true })) && onStatus("CANCELLED")}>
              Cancel event
            </Btn>
          )}
          <Btn disabled={busy} onClick={onEdit}>
            <Pencil size={15} /> Edit
          </Btn>
          {next && (
            <Btn variant="accent" disabled={busy} onClick={() => onStatus(next)}>
              Mark {statusOf(next).label.toLowerCase()}
            </Btn>
          )}
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Pill tone={st.tone}>{st.label}</Pill>
        <span className="flex items-center gap-1.5 text-sm text-[var(--brand-text-muted)]">
          <CalendarDays size={15} /> {fmtDate(e.event_date)}, {fmtTime(e.start_time)} – {fmtTime(e.end_time)}
        </span>
      </div>
      <dl className="mb-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
        <dt className="text-[var(--brand-text-muted)]">Venue</dt>
        <dd className="font-semibold">{venue?.name ?? "—"}</dd>
        {e.event_type && (
          <>
            <dt className="text-[var(--brand-text-muted)]">Type</dt>
            <dd>{e.event_type}</dd>
          </>
        )}
        {e.pax != null && (
          <>
            <dt className="text-[var(--brand-text-muted)]">Pax</dt>
            <dd>
              {e.pax}
              {venue?.capacity && e.pax > venue.capacity && (
                <span className="ml-2 text-xs font-semibold text-[var(--amber)]">over capacity ({venue.capacity})</span>
              )}
            </dd>
          </>
        )}
        {e.contact_no && (
          <>
            <dt className="text-[var(--brand-text-muted)]">Contact</dt>
            <dd>{e.contact_no}</dd>
          </>
        )}
        {e.package_details && (
          <>
            <dt className="text-[var(--brand-text-muted)]">Package</dt>
            <dd className="whitespace-pre-line">{e.package_details}</dd>
          </>
        )}
        {e.notes && (
          <>
            <dt className="text-[var(--brand-text-muted)]">Notes</dt>
            <dd>{e.notes}</dd>
          </>
        )}
      </dl>

      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        {[
          ["Total fee", formatPeso(e.total_fee), "var(--brand-text)"],
          ["Paid", formatPeso(e.paid), "var(--green)"],
          ["Balance", formatPeso(e.balance), e.balance > 0 ? "var(--amber)" : "var(--green)"],
        ].map(([label, value, tone]) => (
          <div key={label} className="rounded-xl border border-[var(--brand-border)] px-2 py-3">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">{label}</p>
            <p className="mt-1 font-extrabold tabular-nums" style={{ color: tone }}>
              {value}
            </p>
          </div>
        ))}
      </div>

      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Payments</h3>
      {e.payments.length === 0 ? (
        <p className="mb-4 text-sm text-[var(--brand-text-muted)]">No payments yet.</p>
      ) : (
        <ul className="mb-4 divide-y divide-[var(--brand-border)] rounded-xl border border-[var(--brand-border)]">
          {e.payments.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-semibold">{KINDS.find((k) => k.value === p.kind)?.label}</span>{" "}
                <span className="text-xs text-[var(--brand-text-muted)]">
                  {fmtDate(p.paid_on)} · {methodLabel(p.method)}
                  {receiverName(p.receiver_id) ? ` · ${receiverName(p.receiver_id)}` : ""}
                  {p.notes ? ` · ${p.notes}` : ""}
                </span>
              </span>
              <span className={cn("font-bold tabular-nums", p.kind === "REFUND" && "text-[var(--danger)]")}>
                {p.kind === "REFUND" ? "− " : ""}
                {formatPeso(p.amount)}
              </span>
              {isOwner && (
                <button
                  type="button"
                  aria-label={`Delete ${p.kind.toLowerCase()} of ${formatPeso(p.amount)}`}
                  disabled={saving}
                  onClick={() => removePayment(p)}
                  className="text-[var(--brand-text-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {e.status !== "CANCELLED" || e.paid > 0 ? (
        <div className="rounded-xl bg-[var(--bg-2)] p-3">
          <p className="mb-2 text-sm font-semibold">Record a payment</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <select value={pay.kind} onChange={(ev) => setPay({ ...pay, kind: ev.target.value })} aria-label="Kind" className={inputClass}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              placeholder="Amount (₱)"
              aria-label="Amount"
              value={pay.amount}
              onChange={(ev) => setPay({ ...pay, amount: ev.target.value })}
              className={inputClass}
            />
            <input
              type="date"
              aria-label="Date paid"
              value={pay.paidOn}
              onChange={(ev) => setPay({ ...pay, paidOn: ev.target.value })}
              className={inputClass}
            />
            <select value={pay.method} onChange={(ev) => setPay({ ...pay, method: ev.target.value })} aria-label="Method" className={inputClass}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <select
              value={pay.receiverId}
              onChange={(ev) => setPay({ ...pay, receiverId: ev.target.value })}
              aria-label="Received by"
              className={inputClass}
            >
              <option value="">Received by…</option>
              {receivers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <input
              placeholder="Notes"
              aria-label="Payment notes"
              maxLength={500}
              value={pay.notes}
              onChange={(ev) => setPay({ ...pay, notes: ev.target.value })}
              className={inputClass}
            />
          </div>
          <div className="mt-2 flex justify-end">
            <Btn variant="accent" size="sm" disabled={saving || !(Number(pay.amount) > 0)} onClick={addPayment}>
              {saving ? "Saving…" : "Add payment"}
            </Btn>
          </div>
        </div>
      ) : null}
      {e.created_by_name && <p className="mt-3 text-xs text-[var(--brand-text-muted)]">Booked by {e.created_by_name}</p>}
    </Modal>
  );
}

/* ── Venues (owners) ───────────────────────────────────────────── */

type VenueDraft = { id?: string; name: string; capacity: string; baseRate: string; notes: string };

function VenuesPanel({
  venues,
  error,
  onChanged,
  onError,
}: {
  venues: Venue[];
  error: string;
  onChanged: () => void;
  onError: (m: string) => void;
}) {
  const ask = useConfirm();
  const [draft, setDraft] = useState<VenueDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function save(d: VenueDraft) {
    setBusy("form");
    onError("");
    try {
      await apiJson("/api/banquets/venues", {
        method: d.id ? "PATCH" : "POST",
        json: { ...(d.id ? { id: d.id } : {}), name: d.name, capacity: d.capacity, baseRate: d.baseRate, notes: d.notes },
      });
      setDraft(null);
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not save the venue.");
    }
    setBusy(null);
  }

  async function toggle(v: Venue) {
    setBusy(v.id);
    onError("");
    try {
      await apiJson("/api/banquets/venues", { method: "PATCH", json: { id: v.id, isActive: !v.is_active } });
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not update the venue.");
    }
    setBusy(null);
  }

  async function remove(v: Venue) {
    if (!(await ask({ title: `Delete ${v.name}?`, confirmLabel: `Delete ${v.name}`, danger: true }))) return;
    setBusy(v.id);
    onError("");
    try {
      await apiJson(`/api/banquets/venues?id=${encodeURIComponent(v.id)}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not delete the venue.");
    }
    setBusy(null);
  }

  return (
    <>
      <div className="mb-3 flex justify-end">
        <Btn variant="primary" onClick={() => setDraft({ name: "", capacity: "", baseRate: "", notes: "" })}>
          <Plus size={16} /> Add venue
        </Btn>
      </div>
      <Card className="overflow-hidden">
        {venues.length === 0 ? (
          <EmptyState icon={<MapPin size={20} />} title="No venues yet">
            Add each function room or hall you rent out.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-[var(--brand-border)]">
            {venues.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className={cn("block font-semibold", !v.is_active && "text-[var(--brand-text-muted)]")}>{v.name}</span>
                  <span className="block truncate text-xs text-[var(--brand-text-muted)]">
                    {v.capacity ? `Up to ${v.capacity} pax` : "No capacity set"}
                    {v.base_rate != null ? ` · base rate ${formatPeso(v.base_rate)}` : ""}
                    {v.notes ? ` · ${v.notes}` : ""}
                  </span>
                </span>
                <Pill tone={v.is_active ? "green" : "gray"}>{v.is_active ? "Active" : "Inactive"}</Pill>
                <span className="flex gap-1.5">
                  <Btn size="sm" disabled={busy === v.id} onClick={() => toggle(v)}>
                    {v.is_active ? "Deactivate" : "Reactivate"}
                  </Btn>
                  <Btn
                    size="sm"
                    aria-label={`Edit ${v.name}`}
                    onClick={() =>
                      setDraft({
                        id: v.id,
                        name: v.name,
                        capacity: v.capacity != null ? String(v.capacity) : "",
                        baseRate: v.base_rate != null ? String(v.base_rate) : "",
                        notes: v.notes ?? "",
                      })
                    }
                  >
                    <Pencil size={14} />
                  </Btn>
                  <Btn size="sm" variant="danger" aria-label={`Delete ${v.name}`} disabled={busy === v.id} onClick={() => remove(v)}>
                    <Trash2 size={14} />
                  </Btn>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {draft && (
        <Modal
          title={draft.id ? "Edit venue" : "Add venue"}
          error={error}
          onClose={() => {
            setDraft(null);
            onError("");
          }}
          footer={
            <>
              <Btn onClick={() => setDraft(null)}>Cancel</Btn>
              <Btn variant="primary" disabled={!draft.name.trim() || busy === "form"} onClick={() => save(draft)}>
                {busy === "form" ? "Saving…" : draft.id ? "Save changes" : "Add venue"}
              </Btn>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Name">
              <input
                autoFocus
                maxLength={100}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={inputClass}
                placeholder="e.g. Garden Pavilion"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Capacity (pax)">
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={draft.capacity}
                  onChange={(e) => setDraft({ ...draft, capacity: e.target.value })}
                  className={inputClass}
                />
              </Field>
              <Field label="Base rate (₱)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={draft.baseRate}
                  onChange={(e) => setDraft({ ...draft, baseRate: e.target.value })}
                  className={inputClass}
                />
              </Field>
            </div>
            <Field label="Notes">
              <input
                maxLength={1000}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
