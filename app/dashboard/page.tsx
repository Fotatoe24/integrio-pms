"use client";

import { useEffect, useState } from "react";
import { LoadError } from "@/components/addon-ui";
import Link from "next/link";
import {
  CalendarDays,
  House,
  Plus,
  RefreshCw,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useCurrentUser } from "@/lib/session";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { canAccess } from "@/lib/roles";
import { useAccountSettings } from "@/lib/features";

export default function DashboardPage() {
  const [stats, setStats] = useState({
    properties: 0,
    bookings: 0,
    guests: 0,
    revenue: 0,
    loading: true,
  });
  const user = useCurrentUser();
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const { icalEnabled } = useAccountSettings();

  useEffect(() => {
    document.title = "Dashboard";
  }, []);

  useEffect(() => {
    function apply(data: Awaited<ReturnType<typeof dashboardGet<"overview">>> | undefined) {
      setStats({
        properties: data?.properties ?? 0,
        bookings: data?.bookings ?? 0,
        guests: data?.guests ?? 0,
        revenue: data?.revenue ?? 0,
        loading: false,
      });
    }
    async function loadStats() {
      // Paint the last copy at once, then refresh it in the background.
      const cached = dashboardCached("overview");
      if (cached) apply(cached);
      const fresh = await dashboardGet("overview");
      if (fresh || !cached) apply(fresh);
      setLoadFailed(!fresh);
    }
    loadStats();
  }, [reloads]);

  const cards: { label: string; value: string | number; icon: LucideIcon; tone: string }[] = [
    { label: "Units", value: stats.properties, icon: House, tone: "var(--violet)" },
    { label: "Total bookings", value: stats.bookings, icon: CalendarDays, tone: "var(--brand-accent)" },
    {
      label: "Revenue collected",
      value: `₱${stats.revenue.toLocaleString("en-PH")}`,
      icon: Wallet,
      tone: "var(--green)",
    },
    { label: "Guests checked in", value: stats.guests, icon: Users, tone: "var(--amber)" },
  ];

  const actions = [
    { label: "Add unit", href: "/dashboard/properties", icon: Plus },
    { label: "New booking", href: "/dashboard/bookings", icon: Plus },
    { label: "Sync iCal", href: "/dashboard/ical", icon: RefreshCw },
  ].filter(
    (a) =>
      canAccess(user?.role, a.href) &&
      (icalEnabled || a.href !== "/dashboard/ical")
  );

  return (
    <div className="mx-auto max-w-6xl">
      {loadFailed && <LoadError what="your dashboard" stale={!!dashboardCached("overview")} onRetry={() => setReloads((n) => n + 1)} />}
      <div className="mb-7">
        <h1 className="mb-1 text-2xl font-bold tracking-tight">
          Good {getGreeting()}, {user?.name?.split(" ")[0] ?? "there"}
        </h1>
        <p className="text-sm text-[var(--brand-text-muted)]">
          Here&apos;s what&apos;s happening with your units today.
        </p>
      </div>

      <div className="mb-8 grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 shadow-[var(--shadow-s)]"
            >
              <div className="mb-4 flex items-center justify-between">
                <span className="text-sm font-medium text-[var(--brand-text-muted)]">
                  {card.label}
                </span>
                <span
                  className="grid size-9 place-items-center rounded-xl"
                  style={{ color: card.tone, background: `color-mix(in srgb, ${card.tone} 14%, transparent)` }}
                >
                  <Icon size={18} />
                </span>
              </div>
              {stats.loading ? (
                <div className="h-8 w-24 animate-pulse rounded-md bg-[var(--bg-2)]" />
              ) : (
                <div className="text-[28px] font-extrabold leading-8 tracking-tight">
                  {card.value}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {actions.length > 0 && (
        <section className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 shadow-[var(--shadow-s)]">
          <h2 className="mb-4 text-base font-bold">Quick actions</h2>
          <div className="flex flex-wrap gap-3">
            {actions.map((action) => {
              const Icon = action.icon;
              return (
                <Link
                  key={action.label}
                  href={action.href}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-primary-hover)]"
                >
                  <Icon size={16} />
                  {action.label}
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return "morning";
  if (h < 17) return "afternoon";
  return "evening";
}
