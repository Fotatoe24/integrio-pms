"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, ChevronDown, Home, Search, Users } from "lucide-react";
import { roleLabel } from "@/lib/roles";
import { ACCOUNT_FEATURES, FEATURE_KEYS, featureAction, type AccountFeature, type FeatureColumn } from "@/lib/account-features";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/Avatar";
import {
  adminCached,
  adminFetch,
  Card,
  ConfirmDialog,
  ErrorBanner,
  FeatureToggle,
  FilterChips,
  formatDate,
  PageTitle,
  StatusPill,
  useToast,
} from "../ui";

interface Person {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  createdAt: string | null;
}

interface Account extends Person, Record<FeatureColumn, boolean> {
  staff: Person[];
  propertyCount: number;
}

type StatusFilter = "all" | "active" | "suspended";

/** One switch per account feature, in display order. */
const FEATURE_SWITCHES: { feature: AccountFeature; field: FeatureColumn; action: string; label: string; short: string }[] =
  FEATURE_KEYS.map((f) => ({
    feature: f,
    field: ACCOUNT_FEATURES[f].column,
    action: featureAction(f),
    label: ACCOUNT_FEATURES[f].label,
    short: ACCOUNT_FEATURES[f].short,
  }));

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function AdminAccountsPage() {
  // Start from the cached list (this page only renders in the browser).
  const [accounts, setAccounts] = useState<Account[] | null>(
    () => adminCached<{ accounts: Account[] }>("/api/admin/accounts")?.accounts ?? null
  );
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  // "<accountId>:<action>" while that change is saving.
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Account | null>(null);
  const toast = useToast();

  const load = useCallback(() => {
    adminFetch<{ accounts: Account[] }>("/api/admin/accounts").then(
      (d) => setAccounts(d.accounts),
      (e) => setError(e.message)
    );
  }, []);

  useEffect(load, [load]);

  function patchLocal(id: string, change: Partial<Account>) {
    setAccounts((prev) => prev?.map((a) => (a.id === id ? { ...a, ...change } : a)) ?? null);
  }

  async function send(account: Account, action: string, value?: boolean) {
    const key = `${account.id}:${action}`;
    setSaving((s) => new Set(s).add(key));
    setError("");
    try {
      await adminFetch("/api/admin/accounts", {
        method: "PATCH",
        body: JSON.stringify({ id: account.id, action, value }),
      });
      return true;
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Something went wrong", "error");
      return false;
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  }

  /** Flip a feature straight away; put it back if the save fails. */
  async function toggle(account: Account, sw: (typeof FEATURE_SWITCHES)[number]) {
    const value = !account[sw.field];
    patchLocal(account.id, { [sw.field]: value } as Partial<Account>);
    if (await send(account, sw.action, value)) {
      toast.show(`${sw.label} ${value ? "on" : "off"} for ${account.name}`);
    } else {
      patchLocal(account.id, { [sw.field]: !value } as Partial<Account>);
    }
  }

  async function setAccountStatus(account: Account, action: "suspend" | "reactivate") {
    if (await send(account, action)) {
      patchLocal(account.id, { status: action === "suspend" ? "suspended" : "active" });
      toast.show(`${account.name} ${action === "suspend" ? "suspended" : "reactivated"}`);
    }
    setConfirming(null);
  }

  const all = accounts ?? [];
  const suspendedCount = all.filter((a) => a.status === "suspended").length;
  const q = query.trim().toLowerCase();
  const shown = all.filter((a) => {
    if (status === "suspended" && a.status !== "suspended") return false;
    if (status === "active" && a.status === "suspended") return false;
    return !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q);
  });

  return (
    <div>
      <PageTitle title="Accounts" subtitle="Each business account is an owner with their staff and units. Switch features on per account." />
      <ErrorBanner message={error} />

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <label className="relative block w-full md:max-w-sm">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or email"
            aria-label="Search accounts"
            className="w-full rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] py-2.5 pl-10 pr-3 text-sm outline-none focus:border-[var(--brand-accent)]"
          />
        </label>
        <FilterChips
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: "All", count: accounts ? all.length : undefined },
            { value: "active", label: "Active", count: accounts ? all.length - suspendedCount : undefined },
            { value: "suspended", label: "Suspended", count: accounts ? suspendedCount : undefined },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {!accounts ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-xl bg-[var(--bg-2)]" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center">
            <Building2 size={28} className="text-[var(--brand-text-muted)]" />
            <p className="text-sm text-[var(--brand-text-muted)]">
              {q || status !== "all" ? "No accounts match. Try another search or filter." : "No business accounts yet."}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--brand-border)]">
            {shown.map((a) => {
              const open = openId === a.id;
              const suspended = a.status === "suspended";
              const onCount = FEATURE_SWITCHES.filter((f) => a[f.field]).length;
              const statusBusy = saving.has(`${a.id}:suspend`) || saving.has(`${a.id}:reactivate`);
              return (
                <li key={a.id} className={cn(suspended && "bg-[var(--danger)]/[0.03]")}>
                  <div className="grid gap-4 px-5 py-4 xl:grid-cols-[minmax(250px,0.8fr)_minmax(0,1.8fr)_216px] xl:items-center">
                    {/* Who */}
                    <div className="flex min-w-0 items-start gap-3">
                      <Avatar name={a.name} size={40} className={cn(suspended && "opacity-60")} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{a.name}</span>
                          <StatusPill status={a.status} />
                        </div>
                        <p className="break-all text-xs text-[var(--brand-text-muted)]">{a.email}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--brand-text-muted)]">
                          <span className="inline-flex items-center gap-1"><Users size={13} />{plural(a.staff.length, "staff member")}</span>
                          <span className="inline-flex items-center gap-1"><Home size={13} />{plural(a.propertyCount, "unit")}</span>
                          <span>Since {formatDate(a.createdAt)}</span>
                        </p>
                      </div>
                    </div>

                    {/* Features */}
                    <div className="min-w-0">
                      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                        Features · {onCount} of {FEATURE_SWITCHES.length} on
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {FEATURE_SWITCHES.map((f) => (
                          <FeatureToggle
                            key={f.feature}
                            checked={a[f.field]}
                            name={f.short}
                            label={`${f.label} for ${a.name}`}
                            disabled={saving.has(`${a.id}:${f.action}`)}
                            onChange={() => toggle(a, f)}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : a.id)}
                        aria-expanded={open}
                        className="btn-owner ghost-owner"
                      >
                        {open ? "Hide staff" : "Staff"}
                        <ChevronDown size={15} className={cn("transition-transform", open && "rotate-180")} />
                      </button>
                      {suspended ? (
                        <button type="button" disabled={statusBusy} onClick={() => setAccountStatus(a, "reactivate")} className="btn-owner">
                          Reactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={statusBusy}
                          onClick={() => setConfirming(a)}
                          className="btn-owner text-[var(--danger)]!"
                        >
                          Suspend
                        </button>
                      )}
                    </div>
                  </div>

                  {open && (
                    <div className="border-t border-[var(--brand-border)] bg-[var(--bg-2)] px-5 py-3 xl:pl-[72px]">
                      {a.staff.length === 0 ? (
                        <p className="text-sm text-[var(--brand-text-muted)]">No staff on this account yet.</p>
                      ) : (
                        <ul className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                          {a.staff.map((s) => (
                            <li key={s.id} className="flex min-w-0 items-center gap-2.5 rounded-xl bg-[var(--brand-surface)] px-3 py-2">
                              <Avatar name={s.name} size={30} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">{s.name}</span>
                                <span className="block truncate text-xs text-[var(--brand-text-muted)]" title={s.email}>
                                  {roleLabel(s.role)} · {s.email}
                                </span>
                              </span>
                              <StatusPill status={s.status} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {confirming && (
        <ConfirmDialog
          title={`Suspend ${confirming.name}?`}
          danger
          confirmLabel="Suspend account"
          busy={saving.has(`${confirming.id}:suspend`)}
          onClose={() => setConfirming(null)}
          onConfirm={() => setAccountStatus(confirming, "suspend")}
          body={
            <>
              {confirming.name}
              {confirming.staff.length > 0 && ` and their ${plural(confirming.staff.length, "staff member")}`} won&apos;t be able
              to sign in until you reactivate the account. Their data stays as it is.
            </>
          }
        />
      )}
      {toast.node}
    </div>
  );
}
