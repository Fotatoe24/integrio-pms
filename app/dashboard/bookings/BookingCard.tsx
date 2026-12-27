"use client";

import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { Btn, Notice, Pill, formatPeso, inputClass } from "@/components/addon-ui";
import { RoomCharges, type RoomChargesData } from "@/components/RoomCharges";
import { BOOKING_STATUSES, formatClock, formatDay, stayLabel } from "@/lib/booking-rates";
import { cn } from "@/lib/utils";
import { STATUS_TONE, paidTotal, statusLabel, type Booking, type Receiver } from "./types";

const SOURCE_LABEL: Record<string, string> = {
  DIRECT: "Direct",
  AIRBNB: "Airbnb sync",
  MANUAL: "Manual",
  BOT: "Booking bot",
};

const PAY_LABEL: Record<string, string> = {
  DOWNPAYMENT: "Down payment",
  FULL: "Full payment",
  ADDITIONAL: "Additional",
  BALANCE: "Balance",
  REFUND: "Refund",
};

export function BookingCard({
  booking: b,
  charges,
  receivers,
  onEdit,
  onDelete,
  onStatus,
  onChargesSettled,
  clashWith = [],
}: {
  booking: Booking;
  /** Other bookings on the same unit this one clashes with. */
  clashWith?: Booking[];
  charges?: RoomChargesData;
  receivers: Receiver[];
  onEdit: () => void;
  onDelete: () => void;
  onStatus: (status: string) => void;
  onChargesSettled: () => void;
}) {
  const payments = b.Payment ?? [];
  const paid = paidTotal(b);
  const fee = Number(b.totalFee ?? 0);
  const balance = fee - paid;
  const statusId = `status-${b.id}`;

  return (
    <article
      aria-label={`${b.guestName}, ${statusLabel(b.status)}${clashWith.length ? ", clashes with another booking" : ""}`}
      className={cn(
        "rounded-2xl border bg-[var(--brand-surface)] p-4 shadow-[var(--shadow-s)] sm:p-5",
        clashWith.length ? "border-[var(--danger)]" : "border-[var(--brand-border)]"
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--brand-primary)] text-base font-bold text-white"
        >
          {b.guestName.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="truncate text-base font-bold">{b.guestName}</h3>
            <Pill tone={STATUS_TONE[b.status as keyof typeof STATUS_TONE] ?? "gray"}>{statusLabel(b.status)}</Pill>
            {clashWith.length > 0 && <Pill tone="danger">Clash</Pill>}
          </div>
          <p className="truncate text-xs text-[var(--brand-text-muted)]">
            {b.contactNo || b.guestEmail || "No contact"} · {b.guestCount} guest{b.guestCount !== 1 ? "s" : ""}
            {b.platform ? ` · ${b.platform}` : ""}
          </p>
        </div>
      </div>

      {clashWith.length > 0 && (
        <Notice tone="bad" role="none" className="mb-0 mt-3">
          <strong>Double-booked.</strong> Overlaps{" "}
          {clashWith.map((o, i) => (
            <span key={o.id}>
              {i > 0 ? (i === clashWith.length - 1 ? " and " : ", ") : ""}
              <strong>{o.guestName}</strong> ({SOURCE_LABEL[o.source] ?? o.source}, {formatDay(o.checkIn)} – {formatDay(o.checkOut)})
            </span>
          ))}
          . Move or cancel one of them.
        </Notice>
      )}

      {/* The stay, in Manila time, with its type. */}
      <p className="mt-3 rounded-xl bg-[var(--bg-2)] px-3 py-2 text-sm">
        <span className="font-bold">{stayLabel(b.stayType)}</span>
        <span className="text-[var(--brand-text-muted)]"> · {b.Property?.name ?? "Unit"}</span>
        <span className="block">
          <span className="whitespace-nowrap">{formatDay(b.checkIn)}, {formatClock(b.checkIn)}</span> →{" "}
          <span className="whitespace-nowrap">{formatDay(b.checkOut)}, {formatClock(b.checkOut)}</span>
          <span className="text-xs text-[var(--brand-text-muted)]"> Manila time</span>
        </span>
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wider text-[var(--brand-text-muted)]">Fee</dt>
          <dd className="font-semibold">{fee ? formatPeso(fee) : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wider text-[var(--brand-text-muted)]">Paid</dt>
          <dd className="font-semibold">{formatPeso(paid)}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wider text-[var(--brand-text-muted)]">Balance</dt>
          <dd className={cn("font-semibold", balance > 0 ? "text-[var(--amber)]" : "text-[var(--green)]")}>
            {balance > 0 ? formatPeso(balance) : "Paid ✓"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wider text-[var(--brand-text-muted)]">Source</dt>
          <dd className="font-semibold">{SOURCE_LABEL[b.source] ?? b.source}</dd>
        </div>
      </dl>

      {payments.length > 0 && (
        <details className="group mt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-[var(--brand-accent)] sm:min-h-0">
            {payments.length} payment{payments.length !== 1 ? "s" : ""}
            <ChevronDown size={15} className="transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-2)] px-3 py-2 text-sm">
                <span>
                  <strong>{PAY_LABEL[p.type] ?? p.type}</strong>
                  <span className="text-[var(--brand-text-muted)]">
                    {p.method ? ` · ${p.method}` : ""}
                    {p.receivedBy ? ` · to ${p.receivedBy}` : ""}
                    {p.paidAt ? ` · ${formatDay(p.paidAt, { year: true })}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <strong>{formatPeso(p.amount)}</strong>
                  <Pill tone={p.status === "PAID" ? "green" : "amber"}>{statusLabel(p.status)}</Pill>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <RoomCharges bookingId={b.id} guestName={b.guestName} charges={charges} receivers={receivers} onSettled={onChargesSettled} />

      {b.notes && (
        <p className="mt-3 border-l-2 border-[var(--line-2)] pl-3 text-sm text-[var(--brand-text-muted)]">{b.notes}</p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--brand-border)] pt-3">
        <label htmlFor={statusId} className="sr-only">
          Status for {b.guestName}
        </label>
        <select
          id={statusId}
          value={b.status}
          onChange={(e) => onStatus(e.target.value)}
          className={cn(inputClass, "h-11 w-full py-0 sm:h-9 sm:w-auto")}
        >
          {BOOKING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
        <div className="flex flex-1 justify-end gap-2">
          <Btn onClick={onEdit} aria-label={`Edit ${b.guestName}'s booking`} className="h-11 flex-1 sm:h-9 sm:flex-none">
            <Pencil size={14} aria-hidden /> Edit
          </Btn>
          <Btn
            variant="danger"
            onClick={onDelete}
            aria-label={`Delete ${b.guestName}'s booking`}
            className="h-11 flex-1 sm:h-9 sm:flex-none"
          >
            <Trash2 size={14} aria-hidden /> Delete
          </Btn>
        </div>
      </div>
    </article>
  );
}
