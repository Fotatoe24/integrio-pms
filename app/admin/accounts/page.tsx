"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { roleLabel } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { adminCached, adminFetch, Card, ErrorBanner, formatDate, PageTitle, StatusPill, Switch } from "../ui";

interface Person {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  createdAt: string | null;
}

interface Account extends Person {
  ical_enabled: boolean;
  commission_enabled: boolean;
  staff: Person[];
  propertyCount: number;
}

export default function AdminAccountsPage() {
  // Start from the cached list (this page only renders in the browser).
  const [accounts, setAccounts] = useState<Account[] | null>(
    () => adminCached<{ accounts: Account[] }>("/api/admin/accounts")?.accounts ?? null
  );
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(() => {
    adminFetch<{ accounts: Account[] }>("/api/admin/accounts").then(
      (d) => setAccounts(d.accounts),
      (e) => setError(e.message)
    );
  }, []);

  useEffect(load, [load]);

  async function act(account: Account, action: string, value?: boolean) {
    if (
      action === "suspend" &&
      !confirm(`Suspend ${account.name}? They and their ${account.staff.length} staff won't be able to sign in.`)
    ) {
      return;
    }
    setBusyId(account.id);
    setError("");
    try {
      await adminFetch("/api/admin/accounts", {
        method: "PATCH",
        body: JSON.stringify({ id: account.id, action, value }),
      });
      setAccounts((prev) =>
        prev?.map((a) =>
          a.id !== account.id
            ? a
            : action === "set_ical"
            ? { ...a, ical_enabled: !!value }
            : action === "set_commission"
            ? { ...a, commission_enabled: !!value }
            : { ...a, status: action === "suspend" ? "suspended" : "active" }
        ) ?? null
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
    setBusyId(null);
  }

  const q = query.trim().toLowerCase();
  const shown = (accounts ?? []).filter(
    (a) => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q)
  );

  return (
    <div>
      <PageTitle title="Accounts" subtitle="Each business account is an owner with their staff and properties" />
      <ErrorBanner message={error} />

      <label className="relative mb-4 block max-w-sm">
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name or email"
          aria-label="Search accounts"
          className="w-full rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] py-2.5 pl-10 pr-3 text-sm outline-none focus:border-[var(--brand-accent)]"
        />
      </label>

      <Card className="overflow-hidden">
        <div className="hidden grid-cols-[1fr_70px_90px_110px_70px_110px_130px] gap-3 border-b border-[var(--brand-border)] px-5 py-3 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)] md:grid">
          <span>Account</span>
          <span>Staff</span>
          <span>Properties</span>
          <span>Status</span>
          <span>iCal</span>
          <span>Commission</span>
          <span className="text-right">Actions</span>
        </div>

        {!accounts ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-[var(--bg-2)]" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="p-8 text-center text-sm text-[var(--brand-text-muted)]">
            {q ? "No accounts match your search." : "No accounts yet."}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--brand-border)]">
            {shown.map((a) => {
              const open = openId === a.id;
              return (
                <li key={a.id}>
                  <div className="grid grid-cols-2 items-center gap-3 px-5 py-3.5 md:grid-cols-[1fr_70px_90px_110px_70px_110px_130px]">
                    <button
                      type="button"
                      onClick={() => setOpenId(open ? null : a.id)}
                      aria-expanded={open}
                      className="col-span-2 flex min-w-0 items-center gap-2 text-left md:col-span-1"
                    >
                      <ChevronDown
                        size={16}
                        className={cn("shrink-0 text-[var(--brand-text-muted)] transition-transform", open && "rotate-180")}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{a.name}</span>
                        <span className="block truncate text-xs text-[var(--brand-text-muted)]">
                          {a.email} · since {formatDate(a.createdAt)}
                        </span>
                      </span>
                    </button>
                    <span className="text-sm"><span className="md:hidden text-[var(--brand-text-muted)]">Staff </span>{a.staff.length}</span>
                    <span className="text-sm"><span className="md:hidden text-[var(--brand-text-muted)]">Properties </span>{a.propertyCount}</span>
                    <span><StatusPill status={a.status} /></span>
                    <span className="flex items-center gap-2">
                      <span className="text-sm text-[var(--brand-text-muted)] md:hidden">iCal</span>
                      <Switch
                        checked={a.ical_enabled}
                        disabled={busyId === a.id}
                        label={`iCal sync for ${a.name}`}
                        onChange={() => act(a, "set_ical", !a.ical_enabled)}
                      />
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-sm text-[var(--brand-text-muted)] md:hidden">Commission</span>
                      <Switch
                        checked={a.commission_enabled}
                        disabled={busyId === a.id}
                        label={`Commissions for ${a.name}`}
                        onChange={() => act(a, "set_commission", !a.commission_enabled)}
                      />
                    </span>
                    <span className="col-span-2 text-right md:col-span-1">
                      {a.status === "suspended" ? (
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => act(a, "reactivate")}
                          className="btn-owner"
                        >
                          Reactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => act(a, "suspend")}
                          className="btn-owner text-[var(--danger)]!"
                        >
                          Suspend
                        </button>
                      )}
                    </span>
                  </div>

                  {open && (
                    <div className="bg-[var(--bg-2)] px-5 py-3 md:pl-12">
                      {a.staff.length === 0 ? (
                        <p className="text-sm text-[var(--brand-text-muted)]">No staff on this account.</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {a.staff.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                              <span className="font-medium">{s.name}</span>
                              <span className="text-[var(--brand-text-muted)]">{s.email}</span>
                              <span className="text-xs text-[var(--brand-text-muted)]">{roleLabel(s.role)}</span>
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
    </div>
  );
}
