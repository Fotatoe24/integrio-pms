"use client";

import { useEffect, useState } from "react";
import { LoadError } from "@/components/addon-ui";
import { useConfirm, useToast } from "@/components/feedback";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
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

const TYPE_COLORS: Record<string, { bg: string; color: string }> = {
  DOWNPAYMENT: { bg: "#dbeafe", color: "#1e40af" },
  BALANCE: { bg: "#d1fae5", color: "#065f46" },
  FULL: { bg: "#ede9fe", color: "#5b21b6" },
  REFUND: { bg: "#fee2e2", color: "#991b1b" },
};

const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  PENDING: { bg: "#fff3cd", color: "#856404" },
  PAID: { bg: "#d4edda", color: "#155724" },
  OVERDUE: { bg: "#f8d7da", color: "#721c24" },
  CANCELLED: { bg: "#e2e3e5", color: "#383d41" },
};

export default function FinancialsPage() {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [income, setIncome] = useState<IncomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    bookingId: "",
    type: "DOWNPAYMENT",
    amount: "",
    status: "PENDING",
    paidAt: "",
    notes: "",
  });

  useEffect(() => {
    loadData();
  }, []);

  const [loadFailed, setLoadFailed] = useState(false);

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
    setForm({
      bookingId: bookings[0]?.id || "",
      type: "DOWNPAYMENT",
      amount: "",
      status: "PENDING",
      paidAt: "",
      notes: "",
    });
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
      body: p ? `${p.type} · ₱${Number(p.amount).toLocaleString("en-PH")}. This can't be undone.` : "This can't be undone.",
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

  const filtered =
    filterStatus === "ALL"
      ? payments
      : payments.filter((p) => p.status === filterStatus);
  const pager = usePagination(filtered, filterStatus);

  // Summary stats
  const totalIncome = payments
    .filter((p) => p.status === "PAID" && p.type !== "REFUND")
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const totalPending = payments
    .filter((p) => p.status === "PENDING")
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const totalOverdue = payments
    .filter((p) => p.status === "OVERDUE")
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const totalRefunds = payments
    .filter((p) => p.type === "REFUND" && p.status === "PAID")
    .reduce((sum, p) => sum + Number(p.amount), 0);

  const summaryCards = [
    {
      label: "Total Income",
      value: totalIncome,
      color: "var(--green)",
      icon: "💰",
      prefix: "₱",
    },
    {
      label: "Pending",
      value: totalPending,
      color: "#f39c12",
      icon: "⏳",
      prefix: "₱",
    },
    {
      label: "Overdue",
      value: totalOverdue,
      color: "var(--danger)",
      icon: "⚠️",
      prefix: "₱",
    },
    {
      label: "Refunds",
      value: totalRefunds,
      color: "var(--brand-text-muted)",
      icon: "↩️",
      prefix: "₱",
    },
  ];

  return (
    <div>
      {loadFailed && <LoadError what="finances" stale={payments.length > 0} onRetry={loadData} />}
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 24,
        }}
      >
        <div>
          <h1
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: "var(--brand-text)",
              marginBottom: 4,
            }}
          >
            Financials
          </h1>
          <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>
            Track income, payments and receivables
          </p>
        </div>
        <button
          onClick={openAdd}
          disabled={bookings.length === 0}
          style={{
            background: "var(--brand-gradient)",
            color: "white",
            border: "none",
            borderRadius: 10,
            padding: "10px 20px",
            fontSize: 14,
            fontWeight: 600,
            cursor: bookings.length === 0 ? "not-allowed" : "pointer",
            opacity: bookings.length === 0 ? 0.5 : 1,
            display: "flex",
            alignItems: "center",
            gap: 8,
            boxShadow: "0 4px 16px rgba(44,181,176,0.3)",
          }}
        >
          <span style={{ fontSize: 18 }}>+</span> Add Payment
        </button>
      </div>

      {/* Summary cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 16,
          marginBottom: 28,
        }}
      >
        {summaryCards.map((card) => (
          <div
            key={card.label}
            style={{
              background: "var(--popover)",
              borderRadius: 16,
              padding: "20px 24px",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              borderTop: `4px solid ${card.color}`,
            }}
          >
            <div style={{ fontSize: 24, marginBottom: 8 }}>{card.icon}</div>
            <div
              style={{
                fontSize: 22,
                fontWeight: 800,
                color: "var(--brand-text)",
                marginBottom: 2,
              }}
            >
              {card.prefix}
              {card.value.toLocaleString("en-PH", { minimumFractionDigits: 2 })}
            </div>
            <div
              style={{
                fontSize: 12,
                color: "var(--brand-text-muted)",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
              }}
            >
              {card.label}
            </div>
          </div>
        ))}
      </div>

      {income && <IncomeBySource income={income} />}

      {/* Filter tabs */}
      <div
        style={{ display: "flex", gap: 8, marginBottom: 20, flexWrap: "wrap" }}
      >
        {["ALL", "PENDING", "PAID", "OVERDUE", "CANCELLED"].map((s) => (
          <button
            key={s}
            onClick={() => setFilterStatus(s)}
            style={{
              padding: "6px 16px",
              borderRadius: 20,
              fontSize: 13,
              fontWeight: 600,
              border: filterStatus === s ? "none" : "1.5px solid var(--brand-border)",
              background: filterStatus === s ? "var(--brand-primary)" : "var(--popover)",
              color: filterStatus === s ? "white" : "var(--brand-text-muted)",
              cursor: "pointer",
            }}
          >
            {s === "ALL" ? "All" : s}
          </button>
        ))}
      </div>

      {/* No bookings warning */}
      {!loading && bookings.length === 0 && (
        <div
          style={{
            background: "#fff3cd",
            border: "1px solid #ffc107",
            borderRadius: 12,
            padding: "14px 20px",
            marginBottom: 24,
            fontSize: 14,
            color: "#856404",
          }}
        >
          ⚠️ Add bookings first before recording payments.
          <a
            href="/dashboard/bookings"
            style={{ color: "var(--brand-text)", fontWeight: 600, marginLeft: 8 }}
          >
            Go to Bookings →
          </a>
        </div>
      )}

      {/* Payments list */}
      {loading ? (
        <SkeletonList rows={5} label="Loading payments" />
      ) : filtered.length === 0 ? (
        <div
          style={{
            background: "var(--popover)",
            borderRadius: 16,
            padding: 60,
            textAlign: "center",
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
          }}
        >
          <div style={{ fontSize: 48, marginBottom: 16 }}>💳</div>
          <h3 style={{ color: "var(--brand-text)", marginBottom: 8 }}>
            No payments found
          </h3>
          <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>
            Record your first payment to start tracking financials
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {pager.pageItems.map((p) => (
            <div
              key={p.id}
              style={{
                background: "var(--popover)",
                borderRadius: 16,
                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                padding: "18px 24px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 12,
                borderLeft: `4px solid ${STATUS_COLORS[p.status]?.bg}`,
              }}
            >
              <div style={{ flex: 1, minWidth: 200 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 4,
                  }}
                >
                  <span
                    style={{
                      padding: "2px 10px",
                      borderRadius: 12,
                      fontSize: 11,
                      fontWeight: 700,
                      background: TYPE_COLORS[p.type]?.bg,
                      color: TYPE_COLORS[p.type]?.color,
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                    }}
                  >
                    {p.type}
                  </span>
                  <span
                    style={{
                      padding: "2px 10px",
                      borderRadius: 12,
                      fontSize: 11,
                      fontWeight: 700,
                      background: STATUS_COLORS[p.status]?.bg,
                      color: STATUS_COLORS[p.status]?.color,
                    }}
                  >
                    {p.status}
                  </span>
                </div>
                <div
                  style={{
                    fontWeight: 700,
                    color: "var(--brand-text)",
                    fontSize: 16,
                    marginBottom: 2,
                  }}
                >
                  ₱
                  {Number(p.amount).toLocaleString("en-PH", {
                    minimumFractionDigits: 2,
                  })}
                </div>
                <div style={{ fontSize: 13, color: "var(--brand-text-muted)" }}>
                  👤 {p.Booking?.guestName} · 🏠 {p.Booking?.Property?.name}
                  {p.paidAt &&
                    ` · Paid ${new Date(p.paidAt).toLocaleDateString("en-PH", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}`}
                </div>
                {p.notes && (
                  <div style={{ fontSize: 12, color: "#aab4be", marginTop: 4 }}>
                    📝 {p.notes}
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {p.status === "PENDING" && (
                  <button
                    onClick={() => markPaid(p.id)}
                    style={{
                      padding: "6px 14px",
                      borderRadius: 8,
                      fontSize: 12,
                      fontWeight: 600,
                      border: "none",
                      background: "#d4edda",
                      color: "#155724",
                      cursor: "pointer",
                    }}
                  >
                    ✓ Mark Paid
                  </button>
                )}
                <button
                  onClick={() => openEdit(p)}
                  style={{
                    padding: "6px 14px",
                    borderRadius: 8,
                    fontSize: 12,
                    fontWeight: 600,
                    border: "1.5px solid var(--brand-border)",
                    background: "var(--brand-surface)",
                    color: "var(--brand-text)",
                    cursor: "pointer",
                  }}
                >
                  Edit
                </button>
                <button
                  onClick={() => handleDelete(p.id)}
                  style={{
                    padding: "6px 14px",
                    borderRadius: 8,
                    fontSize: 12,
                    fontWeight: 600,
                    border: "1.5px solid #fecaca",
                    background: "#fef2f2",
                    color: "var(--danger)",
                    cursor: "pointer",
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!loading && <Pagination pager={pager} noun="payments" />}

      {/* Modal */}
      {showForm && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 200,
            padding: 24,
            overflowY: "auto",
          }}
        >
          <div
            style={{
              background: "var(--brand-surface)",
              borderRadius: 20,
              padding: 36,
              width: "100%",
              maxWidth: 500,
              margin: "auto",
              boxShadow: "0 32px 80px rgba(0,0,0,0.3)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 28,
              }}
            >
              <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--brand-text)" }}>
                {editingId ? "Edit Payment" : "Add Payment"}
              </h2>
              <button
                onClick={() => setShowForm(false)}
                style={{
                  background: "var(--bg-2)",
                  border: "none",
                  borderRadius: 8,
                  width: 32,
                  height: 32,
                  cursor: "pointer",
                  fontSize: 18,
                  color: "var(--brand-text-muted)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                ×
              </button>
            </div>

            <form
              onSubmit={handleSave}
              style={{ display: "flex", flexDirection: "column", gap: 16 }}
            >
              {/* Booking */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--brand-text-muted)",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    marginBottom: 8,
                  }}
                >
                  Booking *
                </label>
                <select
                  value={form.bookingId}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, bookingId: e.target.value }))
                  }
                  required
                  style={{
                    width: "100%",
                    padding: "11px 14px",
                    border: "1.5px solid var(--brand-border)",
                    borderRadius: 10,
                    fontSize: 14,
                    color: "var(--brand-text)",
                    outline: "none",
                    background: "var(--brand-surface)",
                  }}
                >
                  {bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.guestName} — {b.Property?.name} (
                      {new Date(b.checkIn).toLocaleDateString("en-PH", {
                        month: "short",
                        day: "numeric",
                      })}
                      )
                    </option>
                  ))}
                </select>
              </div>

              {/* Type + Amount */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 12,
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--brand-text-muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      marginBottom: 8,
                    }}
                  >
                    Type *
                  </label>
                  <select
                    value={form.type}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, type: e.target.value }))
                    }
                    style={{
                      width: "100%",
                      padding: "11px 14px",
                      border: "1.5px solid var(--brand-border)",
                      borderRadius: 10,
                      fontSize: 14,
                      color: "var(--brand-text)",
                      outline: "none",
                      background: "var(--brand-surface)",
                    }}
                  >
                    {["DOWNPAYMENT", "BALANCE", "FULL", "REFUND"].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--brand-text-muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      marginBottom: 8,
                    }}
                  >
                    Amount (₱) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.amount}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, amount: e.target.value }))
                    }
                    required
                    placeholder="0.00"
                    style={{
                      width: "100%",
                      padding: "11px 14px",
                      border: "1.5px solid var(--brand-border)",
                      borderRadius: 10,
                      fontSize: 14,
                      color: "var(--brand-text)",
                      outline: "none",
                    }}
                  />
                </div>
              </div>

              {/* Status + Paid date */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 12,
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--brand-text-muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      marginBottom: 8,
                    }}
                  >
                    Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value }))
                    }
                    style={{
                      width: "100%",
                      padding: "11px 14px",
                      border: "1.5px solid var(--brand-border)",
                      borderRadius: 10,
                      fontSize: 14,
                      color: "var(--brand-text)",
                      outline: "none",
                      background: "var(--brand-surface)",
                    }}
                  >
                    {["PENDING", "PAID", "OVERDUE", "CANCELLED"].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--brand-text-muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      marginBottom: 8,
                    }}
                  >
                    Date Paid
                  </label>
                  <input
                    type="date"
                    value={form.paidAt}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, paidAt: e.target.value }))
                    }
                    style={{
                      width: "100%",
                      padding: "11px 14px",
                      border: "1.5px solid var(--brand-border)",
                      borderRadius: 10,
                      fontSize: 14,
                      color: "var(--brand-text)",
                      outline: "none",
                    }}
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--brand-text-muted)",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    marginBottom: 8,
                  }}
                >
                  Notes
                </label>
                <textarea
                  value={form.notes}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, notes: e.target.value }))
                  }
                  placeholder="Optional notes..."
                  rows={2}
                  style={{
                    width: "100%",
                    padding: "11px 14px",
                    border: "1.5px solid var(--brand-border)",
                    borderRadius: 10,
                    fontSize: 14,
                    color: "var(--brand-text)",
                    outline: "none",
                    resize: "vertical",
                    fontFamily: "inherit",
                  }}
                />
              </div>

              {error && (
                <div
                  style={{
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    borderRadius: 8,
                    padding: "10px 14px",
                    fontSize: 13,
                    color: "var(--danger)",
                  }}
                >
                  {error}
                </div>
              )}

              <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  style={{
                    flex: 1,
                    padding: "12px",
                    border: "1.5px solid var(--brand-border)",
                    borderRadius: 10,
                    background: "var(--brand-surface)",
                    color: "var(--brand-text-muted)",
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{
                    flex: 2,
                    padding: "12px",
                    background: "var(--brand-gradient)",
                    border: "none",
                    borderRadius: 10,
                    color: "white",
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: "pointer",
                    opacity: saving ? 0.7 : 1,
                  }}
                >
                  {saving
                    ? "Saving..."
                    : editingId
                    ? "Save Changes"
                    : "Add Payment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
