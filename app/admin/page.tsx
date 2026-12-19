"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { History, TriangleAlert } from "lucide-react";
import { ACCOUNT_FEATURES, FEATURE_KEYS } from "@/lib/account-features";
import { adminCached, adminFetch, Card, ErrorBanner, formatDate, PageTitle } from "./ui";

interface Overview {
  counts: {
    accounts: number;
    suspended: number;
    users: number;
    properties: number;
    bookings: number;
    icalOff: number;
    autoSync: number;
    unassignedProperties: number;
  };
  syncIssues: { id: string; name: string; ownerName: string; lastSyncedAt: string | null }[];
  audit: {
    id: string;
    createdAt: string;
    admin_name: string | null;
    action: string;
    target_name: string | null;
  }[];
  auditAvailable: boolean;
}

const ACTION_LABELS: Record<string, string> = {
  suspend: "suspended account",
  reactivate: "reactivated account",
  ical_on: "turned iCal on for",
  ical_off: "turned iCal off for",
  user_revoked: "revoked access for",
  user_reactivated: "restored access for",
  role_changed: "changed the role of",
  password_reset: "reset the password of",
  commission_on: "turned commissions on for",
  commission_off: "turned commissions off for",
  // Add-ons: "turned Restaurant POS on for", "turned Inventory off for", …
  ...Object.fromEntries(
    FEATURE_KEYS.filter((f) => f !== "ical" && f !== "commission").flatMap((f) => [
      [`${f}_on`, `turned ${ACCOUNT_FEATURES[f].label} on for`],
      [`${f}_off`, `turned ${ACCOUNT_FEATURES[f].label} off for`],
    ])
  ),
};

export default function AdminOverviewPage() {
  // Start from the cached copy (this page only renders in the browser).
  const [data, setData] = useState<Overview | null>(() => adminCached<Overview>("/api/admin/overview") ?? null);
  const [error, setError] = useState("");

  useEffect(() => {
    adminFetch<Overview>("/api/admin/overview").then(setData, (e) => setError(e.message));
  }, []);

  const c = data?.counts;
  const stats = [
    { label: "Business accounts", value: c?.accounts, note: c?.suspended ? `${c.suspended} suspended` : undefined, href: "/admin/accounts" },
    { label: "Users", value: c?.users, href: "/admin/users" },
    { label: "Units", value: c?.properties, note: c?.unassignedProperties ? `${c.unassignedProperties} with no owner` : undefined },
    { label: "Bookings", value: c?.bookings },
    { label: "Auto-syncing units", value: c?.autoSync, note: c?.icalOff ? `iCal off on ${c.icalOff} account${c.icalOff === 1 ? "" : "s"}` : undefined },
  ];

  return (
    <div>
      <PageTitle title="Overview" subtitle="Everything happening across Integrio" />
      <ErrorBanner message={error} />

      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
        {stats.map((s) => {
          const body = (
            <Card className="h-full p-4 transition-shadow hover:shadow-[var(--shadow)]">
              <p className="text-xs font-semibold text-[var(--brand-text-muted)]">{s.label}</p>
              {s.value === undefined ? (
                <div className="mt-2 h-8 w-16 animate-pulse rounded-md bg-[var(--bg-2)]" />
              ) : (
                <p className="mt-1 text-[28px] font-extrabold tracking-tight">{s.value}</p>
              )}
              {s.note && <p className="text-xs text-[var(--amber)]">{s.note}</p>}
            </Card>
          );
          return s.href ? (
            <Link key={s.label} href={s.href}>
              {body}
            </Link>
          ) : (
            <div key={s.label}>{body}</div>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
            <TriangleAlert size={17} className="text-[var(--amber)]" />
            iCal sync problems
          </h2>
          {!data ? (
            <div className="h-20 animate-pulse rounded-xl bg-[var(--bg-2)]" />
          ) : data.syncIssues.length === 0 ? (
            <p className="text-sm text-[var(--brand-text-muted)]">No failing syncs. All good.</p>
          ) : (
            <ul className="divide-y divide-[var(--brand-border)]">
              {data.syncIssues.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span>
                    <span className="font-semibold">{p.name}</span>
                    <span className="text-[var(--brand-text-muted)]"> · {p.ownerName}</span>
                  </span>
                  <span className="whitespace-nowrap text-xs text-[var(--brand-text-muted)]">
                    last OK {formatDate(p.lastSyncedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
            <History size={17} className="text-[var(--violet)]" />
            Recent admin activity
          </h2>
          {!data ? (
            <div className="h-20 animate-pulse rounded-xl bg-[var(--bg-2)]" />
          ) : !data.auditAvailable ? (
            <p className="text-sm text-[var(--brand-text-muted)]">
              The activity log isn&apos;t set up yet. Run the migration in
              db/migrations to start recording admin actions.
            </p>
          ) : data.audit.length === 0 ? (
            <p className="text-sm text-[var(--brand-text-muted)]">No admin actions yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--brand-border)]">
              {data.audit.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span>
                    <span className="font-semibold">{a.admin_name ?? "Admin"}</span>{" "}
                    {ACTION_LABELS[a.action] ?? a.action}{" "}
                    <span className="font-semibold">{a.target_name}</span>
                  </span>
                  <span className="whitespace-nowrap text-xs text-[var(--brand-text-muted)]">
                    {formatDate(a.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
