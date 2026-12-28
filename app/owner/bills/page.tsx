"use client";

import { Plus } from "lucide-react";
import { Btn, Field, Modal, inputClass } from "@/components/addon-ui";
import { useConfirm } from "@/components/feedback";
import React, { useEffect, useState } from "react";
import { useOwnerData } from "../OwnerDataContext";
import { formatCurrency } from "../ownerStyles";
import { readCache, writeCache } from "@/lib/cache";
import { SkeletonList } from "@/components/ui/Skeleton";

interface Property {
  id: string;
  name: string;
  shortName: string | null;
  unitNumber: string | null;
}

interface Bill {
  id: string;
  propertyId: string;
  key: string;
  label: string | null;
  month: string;
  dueDay: number | null;
  recurring: boolean;
  amountDue: number;
  amountPaid: number | null;
  paid: boolean;
  note: string | null;
  paidAt: string | null;
  accountNumber: string | null;
  property: Property | null;
}

// Common bill categories, kept as free-text `key` so owners aren't locked
// into a fixed enum — this list just seeds the dropdown with sane defaults.
const COMMON_KEYS = [
  "electricity",
  "water",
  "internet",
  "association_dues",
  "insurance",
  "other",
];

function monthLabel(monthStr: string) {
  const d = new Date(monthStr);
  return d.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
}

function currentMonthStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    "0"
  )}-01`;
}

function shiftMonth(monthStr: string, delta: number) {
  const [y, m] = monthStr.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

export default function OwnerBillsPage() {
  const ask = useConfirm();
  const { user } = useOwnerData();

  const [month, setMonth] = useState(currentMonthStr());
  const [bills, setBills] = useState<Bill[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    propertyId: "",
    key: "electricity",
    label: "",
    dueDay: "",
    recurring: true,
    amountDue: "",
    accountNumber: "",
    note: "",
  });

  useEffect(() => {
    if (user) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, month]);

  async function load() {
    if (!user) return;
    // Paint the last copy of this month at once, then refresh it.
    const cacheKey = `owner:bills:${month}`;
    const cached = readCache<{ bills: typeof bills; properties: typeof properties }>(cacheKey);
    if (cached) {
      setBills(cached.bills);
      setProperties(cached.properties);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const res = await fetch(
        `/api/owner/bills?owner_id=${user.id}&month=${month}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load bills");
      setBills(json.bills || []);
      setProperties(json.properties || []);
      writeCache(cacheKey, { bills: json.bills || [], properties: json.properties || [] });
      if (!form.propertyId && json.properties?.[0]) {
        setForm((f) => ({ ...f, propertyId: json.properties[0].id }));
      }
    } catch (e) {
      setError((e instanceof Error && e.message) || "Failed to load bills");
    }
    setLoading(false);
  }

  async function handleCreate() {
    if (!user || !form.propertyId || !form.amountDue) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/owner/bills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner_id: user.id,
          propertyId: form.propertyId,
          key: form.key,
          label: form.label || null,
          month,
          dueDay: form.dueDay ? Number(form.dueDay) : null,
          recurring: form.recurring,
          amountDue: Number(form.amountDue),
          accountNumber: form.accountNumber || null,
          note: form.note || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to add bill");
      setShowForm(false);
      setForm((f) => ({
        ...f,
        label: "",
        dueDay: "",
        amountDue: "",
        accountNumber: "",
        note: "",
      }));
      load();
    } catch (e) {
      setError((e instanceof Error && e.message) || "Failed to add bill");
    }
    setSaving(false);
  }

  async function markPaid(bill: Bill) {
    if (!user) return;
    const amountPaid = prompt(
      `Amount paid for ${bill.label || bill.key} (₱${bill.amountDue})?`,
      String(bill.amountDue)
    );
    if (amountPaid === null) return;
    await fetch("/api/owner/bills", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: bill.id,
        owner_id: user.id,
        amountPaid: Number(amountPaid),
        paid: true,
      }),
    });
    load();
  }

  async function unmarkPaid(bill: Bill) {
    if (!user) return;
    await fetch("/api/owner/bills", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: bill.id, owner_id: user.id, paid: false }),
    });
    load();
  }

  async function handleDelete(bill: Bill) {
    if (!user) return;
    if (!(await ask({ title: `Delete ${bill.label || bill.key}?`, body: "This can't be undone.", confirmLabel: `Delete ${bill.label || bill.key}`, danger: true })))
      return;
    await fetch(`/api/owner/bills?id=${bill.id}&owner_id=${user.id}`, {
      method: "DELETE",
    });
    load();
  }

  const totalDue = bills.reduce((s, b) => s + Number(b.amountDue), 0);
  const totalPaid = bills
    .filter((b) => b.paid)
    .reduce((s, b) => s + Number(b.amountPaid ?? b.amountDue), 0);
  const outstanding = totalDue - totalPaid;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Month navigator + add button */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            style={navBtnStyle}
          >
            ‹
          </button>
          <span
            style={{
              fontWeight: 800,
              fontSize: 15,
              minWidth: 150,
              textAlign: "center",
              color: "var(--brand-text)",
            }}
          >
            {monthLabel(month)}
          </span>
          <button
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            style={navBtnStyle}
          >
            ›
          </button>
        </div>

        <Btn variant="primary" onClick={() => setShowForm(true)} disabled={properties.length === 0}>
          <Plus size={16} aria-hidden /> Add bill
        </Btn>
      </div>

      {/* Summary cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
          gap: 16,
        }}
      >
        {[
          { label: "Total due", value: totalDue, color: "var(--brand-text)" },
          { label: "Paid", value: totalPaid, color: "var(--green)" },
          {
            label: "Outstanding",
            value: outstanding,
            color: outstanding > 0 ? "var(--danger)" : "var(--green)",
          },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: "var(--brand-surface)",
              borderRadius: 16,
              border: "1px solid var(--brand-border)",
              padding: "18px 20px",
            }}
          >
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: "var(--brand-text-muted)",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                marginBottom: 6,
              }}
            >
              {s.label}
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, color: s.color }}>
              {formatCurrency(s.value)}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div
          style={{
            background: "color-mix(in srgb, var(--danger) 8%, transparent)",
            border: "1px solid color-mix(in srgb, var(--danger) 30%, transparent)",
            borderRadius: 10,
            padding: "10px 14px",
            fontSize: 13,
            color: "var(--danger)",
          }}
        >
          {error}
        </div>
      )}

      {/* Bills list */}
      {loading ? (
        <SkeletonList rows={3} label="Loading bills" />
      ) : properties.length === 0 ? (
        <EmptyState
          icon="🏠"
          title="No units yet"
          desc="Add a unit first before tracking bills."
        />
      ) : bills.length === 0 ? (
        <EmptyState
          icon="🧾"
          title="No bills for this month"
          desc="Add electricity, water, internet, or other recurring bills using the button above."
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {bills.map((bill) => (
            <div
              key={bill.id}
              style={{
                background: "var(--brand-surface)",
                borderRadius: 20,
                boxShadow: "var(--shadow-s)",
                border: "1px solid var(--brand-border)",
                padding: "18px 24px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 12,
              }}
            >
              <div>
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
                      fontWeight: 700,
                      color: "var(--brand-text)",
                      fontSize: 15,
                    }}
                  >
                    {bill.label || bill.key}
                  </span>
                  {bill.recurring && (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "1px 8px",
                        borderRadius: 999,
                        background: "var(--bg-2, rgba(0,0,0,.05))",
                        color: "var(--brand-text-muted)",
                      }}
                    >
                      RECURRING
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: "var(--brand-text-muted)" }}>
                  🏠 {bill.property?.shortName || bill.property?.name || "Unit"}
                  {bill.dueDay && ` · Due day ${bill.dueDay}`}
                  {bill.accountNumber && ` · Acct ${bill.accountNumber}`}
                </div>
                {bill.note && (
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--brand-text-muted)",
                      marginTop: 4,
                    }}
                  >
                    📝 {bill.note}
                  </div>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div style={{ textAlign: "right" }}>
                  <div
                    style={{
                      fontWeight: 800,
                      fontSize: 16,
                      color: "var(--brand-text)",
                    }}
                  >
                    {formatCurrency(Number(bill.amountDue))}
                  </div>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "2px 10px",
                      borderRadius: 999,
                      background: bill.paid
                        ? "var(--ok-bg)"
                        : "var(--warn-bg)",
                      color: bill.paid ? "var(--green)" : "var(--amber)",
                    }}
                  >
                    {bill.paid ? "Paid" : "Unpaid"}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  {bill.paid ? (
                    <button
                      onClick={() => unmarkPaid(bill)}
                      style={secondaryBtnStyle}
                    >
                      Undo
                    </button>
                  ) : (
                    <button
                      onClick={() => markPaid(bill)}
                      style={primaryBtnStyle}
                    >
                      Mark Paid
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(bill)}
                    style={dangerBtnStyle}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Bill modal */}
      {showForm && (
        <Modal
          title={`Add bill · ${monthLabel(month)}`}
          onClose={() => setShowForm(false)}
          error={error}
          footer={
            <>
              <Btn onClick={() => setShowForm(false)}>Cancel</Btn>
              <Btn variant="primary" onClick={handleCreate} disabled={saving || !form.propertyId || !form.amountDue}>
                {saving ? "Saving…" : "Add bill"}
              </Btn>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <Field label="Unit">
              <select
                value={form.propertyId}
                onChange={(e) => setForm((f) => ({ ...f, propertyId: e.target.value }))}
                className={inputClass}
              >
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName || p.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bill type">
                <select value={form.key} onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))} className={inputClass}>
                  {COMMON_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {k.replace("_", " ")}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Amount due (₱)">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={form.amountDue}
                  onChange={(e) => setForm((f) => ({ ...f, amountDue: e.target.value }))}
                  placeholder="0.00"
                  className={inputClass}
                />
              </Field>
            </div>
            <Field label="Custom label (optional)">
              <input
                type="text"
                value={form.label}
                onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                placeholder="e.g. Meralco — Unit 1116"
                className={inputClass}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Due day of month">
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="31"
                  value={form.dueDay}
                  onChange={(e) => setForm((f) => ({ ...f, dueDay: e.target.value }))}
                  placeholder="e.g. 15"
                  className={inputClass}
                />
              </Field>
              <Field label="Account number">
                <input
                  type="text"
                  value={form.accountNumber}
                  onChange={(e) => setForm((f) => ({ ...f, accountNumber: e.target.value }))}
                  className={inputClass}
                />
              </Field>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[var(--brand-accent)]"
                checked={form.recurring}
                onChange={(e) => setForm((f) => ({ ...f, recurring: e.target.checked }))}
              />
              <span>
                Recurs monthly
                <span className="block text-xs text-[var(--brand-text-muted)]">
                  A reminder for next month. It isn&apos;t created for you yet.
                </span>
              </span>
            </label>
            <Field label="Note (optional)">
              <textarea
                value={form.note}
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                rows={2}
                className={inputClass}
              />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

function EmptyState({
  icon,
  title,
  desc,
}: {
  icon: string;
  title: string;
  desc: string;
}) {
  return (
    <div
      style={{
        background: "var(--brand-surface)",
        borderRadius: 20,
        padding: 60,
        textAlign: "center",
        boxShadow: "var(--shadow-s)",
        border: "1px solid var(--brand-border)",
      }}
    >
      <div style={{ fontSize: 48, marginBottom: 16 }}>{icon}</div>
      <h3 style={{ color: "var(--brand-text)", marginBottom: 8 }}>{title}</h3>
      <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>{desc}</p>
    </div>
  );
}

const navBtnStyle: React.CSSProperties = {
  width: 36,
  height: 36,
  borderRadius: "50%",
  border: "1px solid var(--brand-border)",
  background: "var(--brand-surface)",
  color: "var(--brand-text)",
  cursor: "pointer",
  fontSize: 18,
};

const primaryBtnStyle: React.CSSProperties = {
  padding: "6px 14px",
  borderRadius: 10,
  fontSize: 12,
  fontWeight: 700,
  border: "1px solid var(--ok-line)",
  background: "var(--ok-bg)",
  color: "var(--green)",
  cursor: "pointer",
};

const secondaryBtnStyle: React.CSSProperties = {
  padding: "6px 14px",
  borderRadius: 10,
  fontSize: 12,
  fontWeight: 700,
  border: "1px solid var(--brand-border)",
  background: "var(--brand-surface)",
  color: "var(--brand-text-muted)",
  cursor: "pointer",
};

const dangerBtnStyle: React.CSSProperties = {
  padding: "6px 14px",
  borderRadius: 10,
  fontSize: 12,
  fontWeight: 700,
  border: "1px solid color-mix(in srgb, var(--danger) 30%, transparent)",
  background: "color-mix(in srgb, var(--danger) 8%, transparent)",
  color: "var(--danger)",
  cursor: "pointer",
};
