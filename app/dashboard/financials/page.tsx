"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, CreditCard, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Btn,
  Card,
  EmptyState,
  Field,
  FilterChips,
  LoadError,
  Modal,
  Notice,
  PageHeader,
  Pill,
  Stat,
  formatPeso,
  inputClass,
  type PillTone,
} from "@/components/addon-ui";
import { useConfirm, useToast } from "@/components/feedback";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { formatDay } from "@/lib/booking-rates";
import { SkeletonList } from "@/components/ui/Skeleton";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import { IncomeBySource, type IncomeData } from "@/components/IncomeBySource";

interface Payment {
  id: string;
  bookingId: string;
  type: string;
  amount: number;
  status: string;
  paidAt: string | null;
  notes: string | null;
  Booking?: {
    guestName: string;
    checkIn: string;
    checkOut: string;
    Property?: { name: string };
  };
}

interface Booking {
  id: string;
  guestName: string;
  checkIn: string;
  Property?: { name: string };
}

const PAYMENT_TYPES: { value: string; label: string; tone: PillTone }[] = [
  { value: "DOWNPAYMENT", label: "Down payment", tone: "blue" },
  { value: "BALANCE", label: "Balance", tone: "green" },
  { value: "FULL", label: "Full payment", tone: "violet" },
  { value: "REFUND", label: "Refund", tone: "danger" },
];

const PAYMENT_STATUSES: { value: string; label: string; tone: PillTone }[] = [
  { value: "PENDING", label: "Pending", tone: "amber" },
  { value: "PAID", label: "Paid", tone: "green" },
  { value: "OVERDUE", label: "Overdue", tone: "danger" },
  { value: "CANCELLED", label: "Cancelled", tone: "gray" },
];

const typeInfo = (t: string) => PAYMENT_TYPES.find((x) => x.value === t) ?? { value: t, label: t, tone: "gray" as const };
const statusInfo = (s: string) => PAYMENT_STATUSES.find((x) => x.value === s) ?? { value: s, label: s, tone: "gray" as const };

const EMPTY_FORM = { bookingId: "", type: "DOWNPAYMENT", amount: "", status: "PENDING", paidAt: "", notes: "" };

export default function FinancialsPage() {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [income, setIncome] = useState<IncomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  const [error, setError] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    // Paint the last copy at once, then refresh it in the background.
    const cached = dashboardCached("financials");
    if (cached) {
      setPayments(cached.payments);
      setBookings(cached.bookings as unknown as Booking[]);
      if (cached.income) setIncome(cached.income);
      setLoading(false);
    }
    const data = await dashboardGet("financials");
    setLoadFailed(!data);
    if (data) {
      setPayments(data.payments);
      setBookings(data.bookings as unknown as Booking[]);
      setIncome(data.income);
    }
    setLoading(false);
  }

  function openAdd() {
    setForm({ ...EMPTY_FORM, bookingId: bookings[0]?.id || "" });
    setEditingId(null);
    setError("");
    setShowForm(true);
  }

  function openEdit(p: Payment) {
    setForm({
      bookingId: p.bookingId,
      type: p.type,
      amount: String(p.amount),
      status: p.status,
      paidAt: p.paidAt ? p.paidAt.split("T")[0] : "",
      notes: p.notes || "",
    });
    setEditingId(p.id);
    setError("");
    setShowForm(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");

    const payload = {
      bookingId: form.bookingId,
      type: form.type,
      amount: parseFloat(form.amount),
      status: form.status,
      paidAt: form.paidAt ? new Date(form.paidAt).toISOString() : null,
      notes: form.notes || null,
    };

    const r = await sendPayment(editingId ? "PATCH" : "POST", editingId ? { ...payload, id: editingId } : payload);
    if (!r.ok) {
      setError(r.error);
      setSaving(false);
      return;
    }
    toast(editingId ? "Payment updated" : "Payment added");

    setSaving(false);
    setShowForm(false);
    loadData();
  }

  async function markPaid(id: string) {
    const r = await sendPayment("PATCH", { id, markPaid: true });
    if (r.ok) toast("Marked as paid");
    else toast(r.error, { tone: "error" });
    loadData();
  }

  async function handleDelete(id: string) {
    const p = payments.find((x) => x.id === id);
    const who = p?.Booking?.guestName ? `${p.Booking.guestName}'s ` : "";
    const ok = await confirm({
      title: `Delete ${who}payment?`,
      body: p ? `${typeInfo(p.type).label} · ${formatPeso(p.amount)}. This can't be undone.` : "This can't be undone.",
      confirmLabel: "Delete payment",
      danger: true,
    });
    if (!ok) return;
    const r = await sendPayment("DELETE", undefined, id);
    if (r.ok) toast("Payment deleted");
    else toast(r.error, { tone: "error" });
    loadData();
  }

  /** Payment writes go through the server, which checks the booking is ours. */
  async function sendPayment(method: string, body?: unknown, id?: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const res = await fetch(id ? `/api/payments?id=${encodeURIComponent(id)}` : "/api/payments", {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.ok) return { ok: true };
      const json = await res.json().catch(() => ({}));
      return { ok: false, error: json.error || "Something went wrong." };
    } catch {
      return { ok: false, error: "Couldn't reach the server. Check your connection." };
    }
  }

  const filtered = filterStatus === "ALL" ? payments : payments.filter((p) => p.status === filterStatus);
  const pager = usePagination(filtered, filterStatus);

  const sum = (keep: (p: Payment) => boolean) => payments.filter(keep).reduce((t, p) => t + Number(p.amount), 0);
  const totalIncome = sum((p) => p.status === "PAID" && p.type !== "REFUND");
  const totalPending = sum((p) => p.status === "PENDING");
  const totalOverdue = sum((p) => p.status === "OVERDUE");
  const totalRefunds = sum((p) => p.type === "REFUND" && p.status === "PAID");
  const countOf = (s: string) => payments.filter((p) => p.status === s).length;

  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div>
      {loadFailed && <LoadError what="finances" stale={payments.length > 0} onRetry={loadData} />}
      <PageHeader
        title="Financials"
        subtitle="Track income, payments and receivables"
        actions={
          <Btn variant="primary" onClick={openAdd} disabled={bookings.length === 0}>
            <Plus size={16} aria-hidden /> Add payment
          </Btn>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total income" value={formatPeso(totalIncome)} tone="var(--ok-ink)" note="Paid, excluding refunds" />
        <Stat label="Pending" value={formatPeso(totalPending)} tone="var(--warn-ink)" note={`${countOf("PENDING")} payments`} />
        <Stat label="Overdue" value={formatPeso(totalOverdue)} tone="var(--bad-ink)" note={`${countOf("OVERDUE")} payments`} />
        <Stat label="Refunds" value={formatPeso(totalRefunds)} tone="var(--muted-ink)" note="Paid out" />
      </div>

      {income && <IncomeBySource income={income} />}

      <h2 className="mb-3 mt-2 text-lg font-bold">Payments</h2>
      <FilterChips
        label="Filter payments by status"
        value={filterStatus}
        onChange={setFilterStatus}
        options={[
          { value: "ALL", label: "All", count: payments.length },
          ...PAYMENT_STATUSES.map((s) => ({ value: s.value, label: s.label, count: countOf(s.value) })),
        ]}
      />

      {!loading && !loadFailed && bookings.length === 0 && (
        <Notice tone="warn">
          Add a booking first, then record its payments.{" "}
          <Link href="/dashboard/bookings" className="font-semibold underline underline-offset-2">
            Go to bookings
          </Link>
        </Notice>
      )}

      {loading ? (
        <SkeletonList rows={5} label="Loading payments" />
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState icon={<CreditCard size={20} />} title={payments.length ? "No payments match" : "No payments yet"}>
            {payments.length ? "Try another status." : "Record a payment to start tracking income."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {pager.pageItems.map((p) => {
            const type = typeInfo(p.type);
            const status = statusInfo(p.status);
            const who = p.Booking?.guestName || "Guest";
            return (
              <li key={p.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <Pill tone={type.tone}>{type.label}</Pill>
                      <Pill tone={status.tone}>{status.label}</Pill>
                    </div>
                    <p className="text-base font-bold">{formatPeso(p.amount)}</p>
                    <p className="text-sm text-[var(--brand-text-muted)]">
                      {who}
                      {p.Booking?.Property?.name && ` · ${p.Booking.Property.name}`}
                      {p.paidAt && ` · Paid ${formatDay(p.paidAt, { year: true, weekday: false })}`}
                    </p>
                    {p.notes && <p className="mt-1 text-xs text-[var(--brand-text-muted)]">{p.notes}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {p.status === "PENDING" && (
                      <Btn onClick={() => markPaid(p.id)} aria-label={`Mark ${who}'s payment paid`}>
                        <Check size={15} aria-hidden /> Mark paid
                      </Btn>
                    )}
                    <Btn onClick={() => openEdit(p)} aria-label={`Edit ${who}'s payment`}>
                      <Pencil size={14} aria-hidden /> Edit
                    </Btn>
                    <Btn variant="danger" onClick={() => handleDelete(p.id)} aria-label={`Delete ${who}'s payment`}>
                      <Trash2 size={14} aria-hidden /> Delete
                    </Btn>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {!loading && <Pagination pager={pager} noun="payments" />}

      {showForm && (
        <Modal
          title={editingId ? "Edit payment" : "Add payment"}
          onClose={() => setShowForm(false)}
          error={error}
          footer={
            <>
              <Btn onClick={() => setShowForm(false)}>Cancel</Btn>
              <Btn variant="primary" type="submit" form="payment-form" disabled={saving}>
                {saving ? "Saving…" : editingId ? "Save changes" : "Add payment"}
              </Btn>
            </>
          }
        >
          <form id="payment-form" onSubmit={handleSave} className="flex flex-col gap-4">
            <Field label="Booking">
              <select value={form.bookingId} onChange={set("bookingId")} required className={inputClass}>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.guestName} — {b.Property?.name} ({formatDay(b.checkIn, { weekday: false })})
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Type">
                <select value={form.type} onChange={set("type")} className={inputClass}>
                  {PAYMENT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Amount (₱)">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={form.amount}
                  onChange={set("amount")}
                  required
                  placeholder="0.00"
                  className={inputClass}
                />
              </Field>
              <Field label="Status">
                <select value={form.status} onChange={set("status")} className={inputClass}>
                  {PAYMENT_STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Date paid">
                <input type="date" value={form.paidAt} onChange={set("paidAt")} className={inputClass} />
              </Field>
            </div>
            <Field label="Notes (optional)">
              <textarea value={form.notes} onChange={set("notes")} rows={2} className={inputClass} />
            </Field>
          </form>
        </Modal>
      )}
    </div>
  );
}
