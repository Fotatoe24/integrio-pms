"use client";
// Platform admin: commissions for every business account. Set each
// account's rate per booking, see what each person earned in a month, and
// mark commissions paid.
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Info, Search } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { roleLabel } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { adminCached, adminFetch, Card, ErrorBanner, formatDate, PageTitle, StatusPill } from "../ui";

interface Entry {
  person: string;
  name: string;
  role: string | null;
  onTeam: boolean;
  bookings: number;
  collected: number;
  commission: number;
  paid: { amount: number; paidAt: string; paidBy: string | null } | null;
}

interface AccountCommissions {
  id: string;
  name: string;
  email: string;
  status: string;
  rate: number;
  entries: Entry[];
  unattributed: number;
  totals: { bookings: number; commission: number; paid: number; outstanding: number };
}

interface Response {
  month: string;
  accounts: AccountCommissions[];
  setup: { rates: boolean; payouts: boolean };
}

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { maximumFractionDigits: 2 })}`;

function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-PH", { month: "long", year: "numeric" });
}

const url = (month: string) => `/api/admin/commissions?month=${month}`;

function RateEditor({
  account,
  onSaved,
  disabled,
}: {
  account: AccountCommissions;
  onSaved: (rate: number) => void;
  disabled: boolean;
}) {
  const [value, setValue] = useState(String(account.rate));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = Number(value) !== account.rate && value.trim() !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await adminFetch<{ rate: number }>("/api/admin/commissions", {
        method: "PATCH",
        body: JSON.stringify({ action: "set_rate", ownerId: account.id, rate: Number(value) }),
      });
      onSaved(res.rate);
      setValue(String(res.rate));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-2">
      <label htmlFor={`rate-${account.id}`} className="text-xs font-semibold text-[var(--brand-text-muted)]">
        Rate per booking
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-[var(--brand-text-muted)]">₱</span>
        <input
          id={`rate-${account.id}`}
          type="number"
          min={0}
          step="0.01"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={disabled || busy}
          className="w-28 rounded-lg border border-[var(--brand-border)] bg-[var(--brand-bg)] py-1.5 pl-6 pr-2 text-sm outline-none focus:border-[var(--brand-accent)] disabled:opacity-60"
        />
      </div>
      {changed && (
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-[var(--brand-primary)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save rate"}
        </button>
      )}
      {error && <span className="w-full text-xs text-[var(--danger)]">{error}</span>}
    </form>
  );
}

export default function AdminCommissionsPage() {
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<Response | null>(() => adminCached<Response>(url(thisMonth())) ?? null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback((m: string) => {
    return adminFetch<Response>(url(m)).then(
      (d) => {
        setError("");
        setData(d);
      },
      (e) => setError(e.message)
    );
  }, []);

  useEffect(() => {
    document.title = "Commissions — Integrio admin";
  }, []);

  function go(delta: number) {
    const m = shiftMonth(month, delta);
    setMonth(m);
    setData(adminCached<Response>(url(m)) ?? null);
    load(m);
  }

  useEffect(() => {
    void load(thisMonth());
  }, [load]);

  async function setPaid(account: AccountCommissions, entry: Entry, paid: boolean) {
    const key = `${account.id}:${entry.person}`;
    setBusyKey(key);
    setError("");
    try {
      await adminFetch("/api/admin/commissions", {
        method: "PATCH",
        body: JSON.stringify({
          action: paid ? "mark_paid" : "unmark_paid",
          ownerId: account.id,
          month,
          person: entry.person,
        }),
      });
      load(month);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update");
    }
    setBusyKey(null);
  }

  function rateSaved(accountId: string, rate: number) {
    setData((d) =>
      d && {
        ...d,
        accounts: d.accounts.map((a) => {
          if (a.id !== accountId) return a;
          const entries = a.entries.map((e) => ({ ...e, commission: e.bookings * rate }));
          return {
            ...a,
            rate,
            entries,
            totals: {
              ...a.totals,
              commission: entries.reduce((s, e) => s + e.commission, 0),
              outstanding: entries.filter((e) => !e.paid).reduce((s, e) => s + e.commission, 0),
            },
          };
        }),
      }
    );
  }

  const q = query.trim().toLowerCase();
  const shown = (data?.accounts ?? []).filter(
    (a) => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q)
  );
  const totals = (data?.accounts ?? []).reduce(
    (t, a) => ({
      bookings: t.bookings + a.totals.bookings,
      commission: t.commission + a.totals.commission,
      paid: t.paid + a.totals.paid,
      outstanding: t.outstanding + a.totals.outstanding,
    }),
    { bookings: 0, commission: 0, paid: 0, outstanding: 0 }
  );
  const setupMissing = data && (!data.setup.rates || !data.setup.payouts);

  return (
    <div>
      <PageTitle
        title="Commissions"
        subtitle="What each account's team earned per booking. Owners no longer see this; only platform admins do."
      />
      <ErrorBanner message={error} />

      {setupMissing && (
        <div className="mb-4 flex gap-3 rounded-xl border border-[var(--amber)]/40 bg-[var(--amber)]/10 px-4 py-3 text-sm">
          <Info size={18} className="mt-0.5 shrink-0 text-[var(--amber)]" />
          <p>
            Rates show the default ₱100 and can&apos;t be saved or marked paid until{" "}
            <code className="font-semibold">db/migrations/20261220_commissions.sql</code> is run in Supabase.
          </p>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-1">
          <button type="button" onClick={() => go(-1)} className="grid size-8 place-items-center rounded-lg hover:bg-[var(--bg-2)]" aria-label="Previous month">
            <ChevronLeft size={16} />
          </button>
          <span className="min-w-36 text-center text-sm font-bold" aria-live="polite">{monthLabel(month)}</span>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={month >= thisMonth()}
            className="grid size-8 place-items-center rounded-lg hover:bg-[var(--bg-2)] disabled:opacity-30"
            aria-label="Next month"
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <label className="relative block w-full max-w-xs">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search accounts"
            aria-label="Search accounts"
            className="w-full rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] py-2.5 pl-10 pr-3 text-sm outline-none focus:border-[var(--brand-accent)]"
          />
        </label>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Bookings handled", value: data ? String(totals.bookings) : "—" },
          { label: "Commission earned", value: data ? peso(totals.commission) : "—" },
          { label: "Paid out", value: data ? peso(totals.paid) : "—", tone: "text-[var(--green)]" },
          { label: "Still to pay", value: data ? peso(totals.outstanding) : "—", tone: totals.outstanding > 0 ? "text-[var(--amber)]" : "" },
        ].map((s) => (
          <Card key={s.label} className="p-4">
            <p className="text-xs font-semibold text-[var(--brand-text-muted)]">{s.label}</p>
            <p className={cn("mt-1 text-xl font-extrabold", s.tone)}>{s.value}</p>
          </Card>
        ))}
      </div>

      {!data ? (
        <div role="status" aria-label="Loading commissions" className="flex flex-col gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-2xl bg-[var(--brand-surface)]" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <Card className="p-8 text-center text-sm text-[var(--brand-text-muted)]">
          {q ? "No accounts match your search." : "No business accounts yet."}
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {shown.map((a) => (
            <Card key={a.id} className="overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--brand-border)] px-5 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-bold">{a.name}</h2>
                    {a.status !== "active" && <StatusPill status={a.status} />}
                  </div>
                  <p className="truncate text-xs text-[var(--brand-text-muted)]">{a.email}</p>
                  <p className="mt-1.5 text-sm">
                    <b>{peso(a.totals.commission)}</b>
                    <span className="text-[var(--brand-text-muted)]"> earned · </span>
                    <b className={a.totals.outstanding > 0 ? "text-[var(--amber)]" : "text-[var(--green)]"}>
                      {peso(a.totals.outstanding)}
                    </b>
                    <span className="text-[var(--brand-text-muted)]"> to pay</span>
                  </p>
                </div>
                <RateEditor
                  key={`${a.id}-${a.rate}`}
                  account={a}
                  disabled={!data.setup.rates}
                  onSaved={(rate) => rateSaved(a.id, rate)}
                />
              </div>

              {a.entries.length === 0 ? (
                <p className="px-5 py-5 text-sm text-[var(--brand-text-muted)]">
                  No bookings with a &ldquo;booked by&rdquo; name checking in this month.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                        <th className="px-5 py-2.5">Person</th>
                        <th className="px-3 py-2.5 text-right">Bookings</th>
                        <th className="px-3 py-2.5 text-right">Collected</th>
                        <th className="px-3 py-2.5 text-right">Commission</th>
                        <th className="px-5 py-2.5 text-right">Payout</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--brand-border)] border-t border-[var(--brand-border)]">
                      {a.entries.map((e) => {
                        const key = `${a.id}:${e.person}`;
                        return (
                          <tr key={e.person}>
                            <td className="px-5 py-3">
                              <div className="flex items-center gap-3">
                                <Avatar name={e.name} size={32} />
                                <div className="min-w-0">
                                  <p className="truncate font-semibold">{e.name}</p>
                                  <p className="text-xs text-[var(--brand-text-muted)]">
                                    {e.onTeam ? roleLabel(e.role) : "Not on the team — name typed on bookings"}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">{e.bookings}</td>
                            <td className="px-3 py-3 text-right tabular-nums text-[var(--brand-text-muted)]">{peso(e.collected)}</td>
                            <td className="px-3 py-3 text-right font-bold tabular-nums">{peso(e.commission)}</td>
                            <td className="px-5 py-3 text-right">
                              {e.paid ? (
                                <div className="flex flex-col items-end gap-0.5">
                                  <span className="rounded-full bg-[var(--green)]/13 px-2.5 py-0.5 text-xs font-bold text-[var(--green)]">
                                    Paid {peso(e.paid.amount)}
                                  </span>
                                  <span className="text-[11px] text-[var(--brand-text-muted)]">
                                    {formatDate(e.paid.paidAt)}
                                    {e.paid.amount !== e.commission && " · amount changed since"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void setPaid(a, e, false)}
                                    disabled={busyKey === key}
                                    className="text-[11px] font-semibold text-[var(--brand-text-muted)] hover:text-[var(--danger)] disabled:opacity-50"
                                  >
                                    Undo
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void setPaid(a, e, true)}
                                  disabled={busyKey === key || !data.setup.payouts || e.commission <= 0}
                                  className="btn-owner"
                                >
                                  {busyKey === key ? "Saving…" : "Mark paid"}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {a.unattributed > 0 && (
                <p className="border-t border-[var(--brand-border)] px-5 py-2.5 text-xs text-[var(--brand-text-muted)]">
                  {a.unattributed === 1
                    ? "1 booking this month has no “booked by” name, so it earns no commission."
                    : `${a.unattributed} bookings this month have no “booked by” name, so they earn no commission.`}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
