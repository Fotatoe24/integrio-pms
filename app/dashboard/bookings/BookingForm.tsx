"use client";

// The new / edit booking dialog, in three sections: the stay (unit, type,
// dates, with live availability), the guest, and payment. Save stays off
// while the unit is taken for those dates.
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarDays, Check, Loader2, Plus } from "lucide-react";
import { Btn, Field, Modal, formatPeso, inputClass } from "@/components/addon-ui";
import { useConfirm, useToast } from "@/components/feedback";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import {
  BOOKING_STATUSES,
  PAY_METHODS,
  PLATFORMS,
  STAY_TYPES,
  STAY_TYPE_NAMES,
  defaultCheckOut,
  formatClock,
  formatDay,
  manilaDate,
  manilaInstant,
  parseClock,
  priceStay,
  stayLabel,
} from "@/lib/booking-rates";
import { statusLabel, type Booking, type Property, type Receiver } from "./types";

type PayKey = "dp" | "fp" | "ap";
interface PayRow {
  amount: number;
  date: string;
  method: string;
  receivedBy: string;
}
interface FormState {
  propertyId: string;
  guestName: string;
  guestEmail: string;
  contactNo: string;
  guestCount: number;
  bookedBy: string;
  platform: string;
  stayType: string;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
  hoursStayed: number;
  totalFee: number;
  status: string;
  source: string;
  notes: string;
  pay: Record<PayKey, PayRow>;
}

const PAY_ROWS: { key: PayKey; type: string; label: string }[] = [
  { key: "dp", type: "DOWNPAYMENT", label: "Down payment" },
  { key: "fp", type: "FULL", label: "Full payment" },
  { key: "ap", type: "ADDITIONAL", label: "Additional payment" },
];

const DEFAULT_STAY = "Day (Short) 8AM-8PM";

function blankForm(properties: Property[], receivers: Receiver[]): FormState {
  const rate = STAY_TYPES[DEFAULT_STAY];
  const who = receivers[0]?.name ?? "";
  return {
    propertyId: properties[0]?.id ?? "",
    guestName: "",
    guestEmail: "",
    contactNo: "",
    guestCount: 2,
    bookedBy: getCurrentUser()?.name ?? "",
    platform: "Facebook",
    stayType: DEFAULT_STAY,
    checkIn: "",
    checkOut: "",
    checkInTime: rate.checkIn,
    checkOutTime: rate.checkOut,
    hoursStayed: rate.hours,
    totalFee: rate.weekday,
    status: "CONFIRMED",
    source: "DIRECT",
    notes: "",
    pay: {
      dp: { amount: 0, date: "", method: "Cash", receivedBy: who },
      fp: { amount: 0, date: "", method: "Cash", receivedBy: who },
      ap: { amount: 0, date: "", method: "GCash", receivedBy: who },
    },
  };
}

function formFromBooking(b: Booking, receivers: Receiver[]): FormState {
  const who = receivers[0]?.name ?? "";
  const row = (type: string, method: string): PayRow => {
    // Only paid ones: pending or overdue payments are handled in Financials.
    const p = b.Payment?.find((x) => x.type === type && (!x.status || x.status === "PAID"));
    return {
      amount: p ? Number(p.amount) : 0,
      date: p?.paidAt ? manilaDate(p.paidAt) : "",
      method: p?.method || method,
      receivedBy: p?.receivedBy || who,
    };
  };
  const stayType = b.stayType && STAY_TYPES[b.stayType] ? b.stayType : b.stayType ? "Custom" : DEFAULT_STAY;
  return {
    propertyId: b.propertyId,
    guestName: b.guestName,
    guestEmail: b.guestEmail ?? "",
    contactNo: b.contactNo ?? "",
    guestCount: b.guestCount,
    bookedBy: b.bookedBy ?? "",
    platform: b.platform || "Facebook",
    stayType,
    // Manila dates and times, whatever timezone this browser is in.
    checkIn: manilaDate(b.checkIn),
    checkOut: manilaDate(b.checkOut),
    checkInTime: b.checkInTime || formatClock(b.checkIn),
    checkOutTime: b.checkOutTime || formatClock(b.checkOut),
    hoursStayed: b.hoursStayed ?? 0,
    totalFee: Number(b.totalFee ?? 0),
    status: b.status,
    source: b.source,
    notes: b.notes ?? "",
    pay: { dp: row("DOWNPAYMENT", "Cash"), fp: row("FULL", "Cash"), ap: row("ADDITIONAL", "GCash") },
  };
}

interface AvailResult {
  key: string;
  status: "ok" | "conflict" | "error";
  message: string;
  openStayTypes: string[];
  otherUnits: { id: string; name: string }[];
}

export function BookingForm({
  booking,
  properties,
  receivers,
  bookings,
  onClose,
  onSaved,
}: {
  /** The booking to edit; null for a new one. */
  booking: Booking | null;
  properties: Property[];
  receivers: Receiver[];
  /** Loaded bookings, for the "coming up on this unit" list. */
  bookings: Booking[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() =>
    booking ? formFromBooking(booking, receivers) : blankForm(properties, receivers)
  );
  const initial = useRef(JSON.stringify(form));
  const [showTimes, setShowTimes] = useState(form.stayType === "Custom");
  const [shownPays, setShownPays] = useState<Record<PayKey, boolean>>({
    dp: true,
    fp: form.pay.fp.amount > 0,
    ap: form.pay.ap.amount > 0,
  });
  const [nightCleaning, setNightCleaning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [avail, setAvail] = useState<AvailResult | null>(null);
  const editingId = booking?.id ?? null;

  /* ── Derived ── */
  const checkInIso = manilaInstant(form.checkIn, form.checkInTime);
  const checkOutIso = manilaInstant(form.checkOut, form.checkOutTime);
  const inTimeBad = !!form.checkInTime && !parseClock(form.checkInTime);
  const outTimeBad = !!form.checkOutTime && !parseClock(form.checkOutTime);
  const dateProblem =
    form.checkIn && form.checkOut && checkInIso && checkOutIso && Date.parse(checkOutIso) <= Date.parse(checkInIso)
      ? "Check-out must be after check-in."
      : "";
  const query =
    form.propertyId && checkInIso && checkOutIso && !dateProblem
      ? { propertyId: form.propertyId, checkIn: checkInIso, checkOut: checkOutIso, stayType: form.stayType, excludeId: editingId }
      : null;
  const queryKey = query ? JSON.stringify(query) : "";
  const current = query && avail?.key === queryKey ? avail : null;
  const checking = !!query && !current;
  const cancelled = form.status === "CANCELLED";
  const conflict = !cancelled && current?.status === "conflict";

  // Ask the server whenever the stay changes (debounced; stale answers dropped).
  useEffect(() => {
    if (!queryKey) return;
    const ctl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/bookings/availability", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: queryKey,
          signal: ctl.signal,
        });
        const json = await res.json().catch(() => ({}));
        setAvail(
          res.ok
            ? {
                key: queryKey,
                status: json.available ? "ok" : "conflict",
                message: json.message ?? "",
                openStayTypes: json.openStayTypes ?? [],
                otherUnits: json.otherUnits ?? [],
              }
            : { key: queryKey, status: "error", message: json.error || "Couldn't check availability.", openStayTypes: [], otherUnits: [] }
        );
      } catch {
        if (ctl.signal.aborted) return;
        setAvail({
          key: queryKey,
          status: "error",
          message: "Couldn't check availability. You can still save; it's checked again then.",
          openStayTypes: [],
          otherUnits: [],
        });
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [queryKey]);

  const [openedAt] = useState(() => Date.now());
  const upcoming = useMemo(() => {
    const now = openedAt;
    return bookings
      .filter((b) => b.propertyId === form.propertyId && b.id !== editingId && b.status !== "CANCELLED" && b.status !== "CHECKED_OUT")
      .filter((b) => Date.parse(b.checkOut) >= now)
      .sort((a, b) => Date.parse(a.checkIn) - Date.parse(b.checkIn))
      .slice(0, 3);
  }, [bookings, form.propertyId, editingId, openedAt]);

  const totalPaid = PAY_ROWS.reduce((s, r) => s + (Number(form.pay[r.key].amount) || 0), 0);
  const balance = (Number(form.totalFee) || 0) - totalPaid;

  /* ── Updates ── */
  function update(patch: Partial<FormState>) {
    setForm((f) => {
      const next = { ...f, ...patch };
      const stayChanged = patch.stayType !== undefined && patch.stayType !== f.stayType;
      const inChanged = patch.checkIn !== undefined && patch.checkIn !== f.checkIn;
      // Keep the check-out date in step while it's still the usual one.
      if ((stayChanged || inChanged) && next.checkIn && patch.checkOut === undefined) {
        const wasDefault = !f.checkOut || f.checkOut === defaultCheckOut(f.stayType, f.checkIn) || f.checkOut < next.checkIn;
        if (wasDefault) next.checkOut = defaultCheckOut(next.stayType, next.checkIn);
      }
      if (stayChanged || inChanged || patch.checkOut !== undefined) {
        Object.assign(next, priceStay(next.stayType, next.checkIn, next.checkOut));
      }
      return next;
    });
    if (patch.stayType === "Custom") setShowTimes(true);
  }

  function updatePay(key: PayKey, patch: Partial<PayRow>) {
    setForm((f) => ({ ...f, pay: { ...f.pay, [key]: { ...f.pay[key], ...patch } } }));
  }

  async function close() {
    if (saving) return;
    if (JSON.stringify(form) !== initial.current) {
      const discard = await confirm({
        title: "Discard this booking?",
        body: "What you've typed won't be saved.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        danger: true,
      });
      if (!discard) return;
    }
    onClose();
  }

  const blocker = !form.propertyId
    ? "Choose a unit."
    : !form.checkIn || !form.checkOut
      ? "Choose the dates."
      : inTimeBad || outTimeBad
        ? "Fix the times."
        : dateProblem || (conflict ? "This unit is taken for these dates." : "");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (blocker || saving) return;
    setSaving(true);
    setError("");
    const payload = {
      propertyId: form.propertyId,
      guestName: form.guestName.trim(),
      guestEmail: form.guestEmail.trim() || null,
      contactNo: form.contactNo.trim() || null,
      guestCount: Number(form.guestCount) || 1,
      bookedBy: form.bookedBy.trim() || null,
      platform: form.platform || null,
      stayType: form.stayType || null,
      checkIn: checkInIso,
      checkOut: checkOutIso,
      checkInTime: form.checkInTime || null,
      checkOutTime: form.checkOutTime || null,
      hoursStayed: form.hoursStayed || null,
      totalFee: Number(form.totalFee) || 0,
      status: form.status,
      source: form.source,
      notes: form.notes.trim() || null,
    };
    const payments = PAY_ROWS.map((r) => ({
      type: r.type,
      amount: Number(form.pay[r.key].amount) || 0,
      paidAt: form.pay[r.key].date,
      method: form.pay[r.key].method,
      receivedBy: form.pay[r.key].receivedBy,
    })).filter((p) => p.amount > 0 || editingId);
    try {
      const res = await fetch("/api/bookings", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editingId ?? undefined, booking: payload, payments, nightCleaning }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Couldn't save the booking.");
        setSaving(false);
        return;
      }
      if (json.warning) toast(json.warning, { tone: "error" });
      else if (json.nightCleaning === "already")
        toast(`Saved ${payload.guestName}'s booking. Night cleaning was already in Finances, so it wasn't added again.`);
      else toast(editingId ? `Saved ${payload.guestName}'s booking` : `Booked ${payload.guestName}`);
      setSaving(false);
      onSaved();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setSaving(false);
    }
  }

  const unitName = properties.find((p) => p.id === form.propertyId)?.name ?? "this unit";
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <Modal
      wide
      title={editingId ? `Edit ${booking?.guestName}'s booking` : "New booking"}
      onClose={close}
      error={error}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          <p className="w-full min-w-0 text-sm sm:mr-auto sm:w-auto" aria-live="polite">
            {blocker && (conflict || dateProblem || inTimeBad || outTimeBad) ? (
              <span className="font-semibold text-[var(--danger)]">{blocker}</span>
            ) : (
              <span className="text-[var(--brand-text-muted)]">
                {formatPeso(form.totalFee)}
                {balance > 0 ? ` · ${formatPeso(balance)} to collect` : form.totalFee > 0 ? " · fully paid" : ""}
              </span>
            )}
          </p>
          <Btn onClick={close} className="h-11 flex-1 sm:h-10 sm:flex-none">
            Cancel
          </Btn>
          <Btn
            type="submit"
            form="booking-form"
            variant="accent"
            disabled={!!blocker || saving || checking}
            className="h-11 flex-[2] sm:h-10 sm:min-w-36 sm:flex-none"
          >
            {saving ? "Saving…" : checking ? "Checking…" : editingId ? "Save changes" : "Create booking"}
          </Btn>
        </div>
      }
    >
      {/* Section index: jump around a long form on a phone. */}
      <nav aria-label="Booking form sections" className="-mt-1 mb-4 flex gap-2 overflow-x-auto pb-1">
        {[
          ["bk-stay", "1 · Stay"],
          ["bk-guest", "2 · Guest"],
          ["bk-pay", "3 · Payment"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => jump(id)}
            className="h-9 shrink-0 rounded-full border border-[var(--line-2)] px-3 text-xs font-bold text-[var(--brand-text-muted)] hover:border-[var(--brand-accent)] hover:text-[var(--brand-text)]"
          >
            {label}
          </button>
        ))}
      </nav>

      <form id="booking-form" onSubmit={save} className="flex flex-col gap-6">
        {/* ── 1. Stay ── */}
        <section id="bk-stay" aria-labelledby="bk-stay-h" className="scroll-mt-2">
          <SectionTitle id="bk-stay-h" n={1} title="Stay" note="Times are Manila time." />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Unit" className="sm:col-span-2">
              <select
                value={form.propertyId}
                onChange={(e) => update({ propertyId: e.target.value })}
                required
                className={inputClass}
              >
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>

            <fieldset className="sm:col-span-2">
              <legend className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                Stay type
              </legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {STAY_TYPE_NAMES.map((s) => {
                  const r = STAY_TYPES[s];
                  const on = form.stayType === s;
                  return (
                    <label
                      key={s}
                      className={cn(
                        "flex min-h-14 cursor-pointer flex-col justify-center rounded-xl border px-3 py-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand-accent)]",
                        on
                          ? "border-[var(--brand-accent)] bg-[var(--brand-accent)]/10"
                          : "border-[var(--line-2)] hover:border-[var(--brand-accent)]"
                      )}
                    >
                      <input
                        type="radio"
                        name="stayType"
                        value={s}
                        checked={on}
                        onChange={() => update({ stayType: s })}
                        className="sr-only"
                      />
                      <span className="font-bold">{stayLabel(s)}</span>
                      <span className="text-xs text-[var(--brand-text-muted)]">
                        {s === "Custom" ? "Your own times" : `${r.checkIn} – ${r.checkOut} · ${formatPeso(r.weekday)}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <Field label="Check-in date">
              <input type="date" value={form.checkIn} onChange={(e) => update({ checkIn: e.target.value })} required className={inputClass} />
            </Field>
            <Field label="Check-out date">
              <input
                type="date"
                value={form.checkOut}
                min={form.checkIn || undefined}
                onChange={(e) => update({ checkOut: e.target.value })}
                required
                className={inputClass}
              />
            </Field>

            {showTimes ? (
              <>
                <Field label="Check-in time" hint={inTimeBad ? <span className="text-[var(--danger)]">Use a time like 2:00 PM.</span> : undefined}>
                  <input
                    value={form.checkInTime}
                    onChange={(e) => update({ checkInTime: e.target.value })}
                    placeholder="2:00 PM"
                    aria-invalid={inTimeBad}
                    className={inputClass}
                  />
                </Field>
                <Field label="Check-out time" hint={outTimeBad ? <span className="text-[var(--danger)]">Use a time like 11:00 AM.</span> : undefined}>
                  <input
                    value={form.checkOutTime}
                    onChange={(e) => update({ checkOutTime: e.target.value })}
                    placeholder="11:00 AM"
                    aria-invalid={outTimeBad}
                    className={inputClass}
                  />
                </Field>
              </>
            ) : (
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-[var(--brand-text-muted)] sm:col-span-2">
                <span>
                  In <strong className="text-[var(--brand-text)]">{form.checkInTime}</strong>, out{" "}
                  <strong className="text-[var(--brand-text)]">{form.checkOutTime}</strong> (Manila time)
                </span>
                <button
                  type="button"
                  onClick={() => setShowTimes(true)}
                  className="min-h-11 font-semibold text-[var(--brand-accent)] underline-offset-2 hover:underline sm:min-h-0"
                >
                  Change times
                </button>
              </p>
            )}
          </div>

          <AvailabilityPanel
            query={!!query}
            checking={checking}
            result={current}
            cancelled={cancelled}
            dateProblem={dateProblem}
            unitName={unitName}
            onPickUnit={(id) => update({ propertyId: id })}
            onPickStay={(s) => update({ stayType: s })}
          />

          {upcoming.length > 0 && (
            <div className="mt-3 rounded-xl bg-[var(--bg-2)] px-3 py-2.5">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                Coming up on {unitName}
              </p>
              <ul className="flex flex-col gap-1 text-sm">
                {upcoming.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span>
                      <CalendarDays size={13} className="mr-1 inline align-[-2px] text-[var(--brand-text-muted)]" aria-hidden />
                      {formatDay(b.checkIn)} {formatClock(b.checkIn)} → {formatDay(b.checkOut)} {formatClock(b.checkOut)}
                    </span>
                    <span className="text-[var(--brand-text-muted)]">
                      {b.guestName} · {stayLabel(b.stayType)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* ── 2. Guest ── */}
        <section id="bk-guest" aria-labelledby="bk-guest-h" className="scroll-mt-2">
          <SectionTitle id="bk-guest-h" n={2} title="Guest" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Guest name" className="sm:col-span-2">
              <input
                value={form.guestName}
                onChange={(e) => update({ guestName: e.target.value })}
                required
                autoComplete="off"
                placeholder="Juan dela Cruz"
                className={inputClass}
              />
            </Field>
            <Field label="Contact number">
              <input
                type="tel"
                inputMode="tel"
                value={form.contactNo}
                onChange={(e) => update({ contactNo: e.target.value })}
                placeholder="09XX XXX XXXX"
                className={inputClass}
              />
            </Field>
            <Field label="Guests">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={form.guestCount}
                onChange={(e) => update({ guestCount: Number(e.target.value) })}
                className={inputClass}
              />
            </Field>
            <Field label="Email (optional)">
              <input
                type="email"
                value={form.guestEmail}
                onChange={(e) => update({ guestEmail: e.target.value })}
                placeholder="guest@example.com"
                className={inputClass}
              />
            </Field>
            <Field label="Booked through">
              <select value={form.platform} onChange={(e) => update({ platform: e.target.value })} className={inputClass}>
                {PLATFORMS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </Field>
            <Field label="Booked by (staff)">
              <input value={form.bookedBy} onChange={(e) => update({ bookedBy: e.target.value })} placeholder="Staff name" className={inputClass} />
            </Field>
            <Field label="Status">
              <select value={form.status} onChange={(e) => update({ status: e.target.value })} className={inputClass}>
                {BOOKING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <textarea
                value={form.notes}
                onChange={(e) => update({ notes: e.target.value })}
                rows={2}
                placeholder="Special requests, arrival time…"
                className={cn(inputClass, "resize-y")}
              />
            </Field>
          </div>
        </section>

        {/* ── 3. Payment ── */}
        <section id="bk-pay" aria-labelledby="bk-pay-h" className="scroll-mt-2">
          <SectionTitle
            id="bk-pay-h"
            n={3}
            title="Payment"
            note={form.stayType !== "Custom" ? "Price follows the stay type and dates (Fri–Sun nights at weekend rate)." : undefined}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Total fee (₱)">
              <input
                type="number"
                inputMode="decimal"
                min={0}
                value={form.totalFee}
                onChange={(e) => update({ totalFee: Number(e.target.value) })}
                required
                className={cn(inputClass, "text-base font-bold")}
              />
            </Field>
            <Field label="Hours">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={form.hoursStayed}
                onChange={(e) => update({ hoursStayed: Number(e.target.value) })}
                className={inputClass}
              />
            </Field>
          </div>

          <div className="mt-3 flex flex-col gap-3">
            {PAY_ROWS.filter((r) => shownPays[r.key]).map((r) => (
              <fieldset key={r.key} className="rounded-xl border border-[var(--brand-border)] p-3">
                <legend className="px-1 text-sm font-bold">{r.label}</legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <Field label="Amount (₱)">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      value={form.pay[r.key].amount || ""}
                      onChange={(e) => updatePay(r.key, { amount: Number(e.target.value) })}
                      placeholder="0"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Date paid">
                    <input type="date" value={form.pay[r.key].date} onChange={(e) => updatePay(r.key, { date: e.target.value })} className={inputClass} />
                  </Field>
                  <Field label="Method">
                    <select value={form.pay[r.key].method} onChange={(e) => updatePay(r.key, { method: e.target.value })} className={inputClass}>
                      {PAY_METHODS.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Received by">
                    <select value={form.pay[r.key].receivedBy} onChange={(e) => updatePay(r.key, { receivedBy: e.target.value })} className={inputClass}>
                      <option value="">— Select —</option>
                      {receivers.map((x) => (
                        <option key={x.id} value={x.name}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </fieldset>
            ))}
            <div className="flex flex-wrap gap-2">
              {PAY_ROWS.filter((r) => !shownPays[r.key]).map((r) => (
                <Btn key={r.key} onClick={() => setShownPays((s) => ({ ...s, [r.key]: true }))} className="h-11 sm:h-10">
                  <Plus size={15} aria-hidden /> {r.label}
                </Btn>
              ))}
            </div>
          </div>

          <div
            className={cn(
              "mt-3 flex items-center justify-between gap-3 rounded-xl px-4 py-3",
              balance > 0 ? "bg-[var(--amber)]/12" : "bg-[var(--green)]/12"
            )}
          >
            <span className="text-sm font-semibold">{balance > 0 ? "Balance to collect" : "Fully paid"}</span>
            <span className={cn("text-xl font-extrabold", balance > 0 ? "text-[var(--amber)]" : "text-[var(--green)]")}>
              {formatPeso(Math.max(0, balance))}
            </span>
          </div>

          <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-[var(--brand-border)] px-3 py-2.5">
            <input
              type="checkbox"
              checked={nightCleaning}
              onChange={(e) => setNightCleaning(e.target.checked)}
              className="mt-0.5 size-5 accent-[var(--brand-accent)]"
            />
            <span>
              <span className="block text-sm font-semibold">Night cleaning</span>
              <span className="block text-xs text-[var(--brand-text-muted)]">
                {editingId
                  ? "Adds a ₱300 cleaning expense to Finances after saving, unless this booking already has one."
                  : "Adds a ₱300 cleaning expense to Finances after saving."}
              </span>
            </span>
          </label>
        </section>
      </form>
    </Modal>
  );
}

function SectionTitle({ id, n, title, note }: { id: string; n: number; title: string; note?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
      <h3 id={id} className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider">
        <span className="grid size-6 place-items-center rounded-full bg-[var(--brand-primary)] text-xs text-white" aria-hidden>
          {n}
        </span>
        {title}
      </h3>
      {note && <span className="text-xs text-[var(--brand-text-muted)]">{note}</span>}
    </div>
  );
}

function AvailabilityPanel({
  query,
  checking,
  result,
  cancelled,
  dateProblem,
  unitName,
  onPickUnit,
  onPickStay,
}: {
  query: boolean;
  checking: boolean;
  result: AvailResult | null;
  cancelled: boolean;
  dateProblem: string;
  unitName: string;
  onPickUnit: (id: string) => void;
  onPickStay: (stayType: string) => void;
}) {
  let body: React.ReactNode;
  let tone = "border-[var(--brand-border)] bg-[var(--bg-2)] text-[var(--brand-text-muted)]";
  if (dateProblem) {
    tone = "border-[var(--danger)]/30 bg-[var(--danger)]/10 text-[var(--danger)]";
    body = (
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle size={16} aria-hidden /> {dateProblem}
      </p>
    );
  } else if (!query) {
    body = <p>Pick the dates to see if {unitName} is free.</p>;
  } else if (checking || !result) {
    body = (
      <p className="flex items-center gap-2">
        <Loader2 size={16} className="animate-spin" aria-hidden /> Checking {unitName}…
      </p>
    );
  } else if (result.status === "error") {
    body = <p>{result.message}</p>;
  } else if (result.status === "ok") {
    tone = "border-[var(--green)]/30 bg-[var(--green)]/10 text-[var(--green)]";
    body = (
      <p className="flex items-center gap-2 font-semibold">
        <Check size={16} aria-hidden /> {result.message}
      </p>
    );
  } else {
    tone = cancelled
      ? "border-[var(--brand-border)] bg-[var(--bg-2)] text-[var(--brand-text-muted)]"
      : "border-[var(--danger)]/30 bg-[var(--danger)]/10 text-[var(--danger)]";
    body = (
      <div className="flex flex-col gap-2">
        <p className="flex items-start gap-2 font-semibold">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {result.message}
        </p>
        {cancelled && <p>{"It's set to Cancelled, so it won't hold the unit."}</p>}
        {!cancelled && result.openStayTypes.length > 0 && (
          <div className="text-[var(--brand-text)]">
            <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Still open on {unitName}</p>
            <div className="flex flex-wrap gap-2">
              {result.openStayTypes.map((s) => (
                <Btn key={s} onClick={() => onPickStay(s)} className="h-11 sm:h-9">
                  {stayLabel(s)} · {STAY_TYPES[s].checkIn} – {STAY_TYPES[s].checkOut}
                </Btn>
              ))}
            </div>
          </div>
        )}
        {!cancelled && result.otherUnits.length > 0 && (
          <div className="text-[var(--brand-text)]">
            <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Free for this stay</p>
            <div className="flex flex-wrap gap-2">
              {result.otherUnits.map((u) => (
                <Btn key={u.id} onClick={() => onPickUnit(u.id)} className="h-11 sm:h-9">
                  {u.name} →
                </Btn>
              ))}
            </div>
          </div>
        )}
        {!cancelled && result.openStayTypes.length === 0 && result.otherUnits.length === 0 && (
          <p className="text-[var(--brand-text)]">Nothing else is free for these dates. Try other dates.</p>
        )}
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className={cn("mt-3 rounded-xl border px-3 py-2.5 text-sm", tone)}>
      {body}
    </div>
  );
}
