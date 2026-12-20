import type { CSSProperties } from "react";

export const ROLE_COLORS: Record<string, { bg: string; color: string }> = {
  booker: { bg: "var(--info-bg)", color: "var(--info-ink)" },
  auditor: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  housekeeping: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  owner: { bg: "var(--note-bg)", color: "var(--note-ink)" },
  ADMIN: { bg: "var(--note-bg)", color: "var(--note-ink)" },
  STAFF: { bg: "var(--info-bg)", color: "var(--info-ink)" },
};

export const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  active: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  invited: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  revoked: { bg: "var(--bad-bg)", color: "var(--bad-ink)" },
  PENDING: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  CONFIRMED: { bg: "var(--note-bg)", color: "var(--note-ink)" },
  CHECKED_IN: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  CHECKED_OUT: { bg: "var(--bg-2)", color: "var(--muted-ink)" },
  CANCELLED: { bg: "var(--bad-bg)", color: "var(--bad-ink)" },
  PAID: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  PARTIAL: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  REFUNDED: { bg: "var(--bad-bg)", color: "var(--bad-ink)" },
};

export const CATEGORY_COLORS: Record<string, { bg: string; color: string }> = {
  general: { bg: "var(--bg-2)", color: "var(--muted-ink)" },
  cleaning: { bg: "var(--info-bg)", color: "var(--info-ink)" },
  supplies: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  maintenance: { bg: "var(--bad-bg)", color: "var(--bad-ink)" },
  laundry: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  other: { bg: "var(--note-bg)", color: "var(--note-ink)" },
};

export const FLAG_META: Record<string, { icon: string; label: string }> = {
  PUNCTUALITY: { icon: "⏰", label: "Punctuality" },
  DIRTY_UNIT: { icon: "🧹", label: "Unit not ready" },
  UNPAID_BALANCE: { icon: "💸", label: "Unpaid balance" },
  // Inventory add-on
  LOW_STOCK: { icon: "📦", label: "Low stock" },
  UNIT_SHORT: { icon: "🧺", label: "Unit short on supplies" },
  ITEM_MISSING: { icon: "❓", label: "Item missing" },
  COUNT_TO_REVIEW: { icon: "📋", label: "Stock count to review" },
};

export const inputStyle: CSSProperties = {
  width: "100%",
  padding: "11px 14px",
  border: "1px solid var(--brand-border)",
  borderRadius: 12,
  fontSize: 14,
  color: "var(--brand-text)",
  outline: "none",
  fontFamily: "inherit",
  background: "var(--brand-surface)",
};

export const textareaStyle: CSSProperties = {
  ...inputStyle,
  resize: "vertical",
  lineHeight: 1.6,
};

export const labelStyle: CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 700,
  color: "var(--brand-text)",
  marginBottom: 7,
};

export const paginationBtnStyle = (disabled: boolean): CSSProperties => ({
  padding: "8px 16px",
  borderRadius: 12,
  fontSize: 13,
  fontWeight: 700,
  border: "1px solid var(--brand-border)",
  background: "var(--brand-surface)",
  color: disabled ? "var(--brand-text-muted)" : "var(--brand-text)",
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.5 : 1,
  transition: ".15s",
});

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatCurrency(n: number) {
  return `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
}

export function nights(a: string, b: string) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
}

export function getBookingPaymentBreakdown(b: {
  totalFee: number | null;
  Payment?: { status: string; type: string; amount: number }[];
}) {
  const paidPayments = (b.Payment || []).filter((p) => p.status === "PAID");
  const downPayment = paidPayments
    .filter((p) => p.type === "DOWNPAYMENT")
    .reduce((s, p) => s + Number(p.amount), 0);
  const totalPaid = paidPayments.reduce((s, p) => s + Number(p.amount), 0);
  const totalCost = Number(b.totalFee || 0);
  const balance = Math.max(0, totalCost - totalPaid);
  return { downPayment, totalPaid, totalCost, balance };
}

export function getBookingPaymentState(b: {
  totalFee: number | null;
  Payment?: { status: string; type: string; amount: number }[];
}) {
  const { totalPaid, totalCost } = getBookingPaymentBreakdown(b);
  if (totalPaid <= 0) return "UNPAID";
  if (totalPaid >= totalCost && totalCost > 0) return "FULLY_PAID";
  return "PARTIAL";
}
