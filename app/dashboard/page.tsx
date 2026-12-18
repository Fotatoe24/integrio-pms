"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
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
import { getCurrentUser, useCurrentUser } from "@/lib/session";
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
  const { icalEnabled } = useAccountSettings();

  useEffect(() => {
    document.title = "Dashboard";
  }, []);

  useEffect(() => {
    async function loadStats() {
      const user = getCurrentUser();
      if (!user) return;

      const ownerId = user.owner_id ?? user.id;

      // Step 1 — get this owner's properties
      const { data: props } = await supabase
        .from("Property")
        .select("id")
        .eq("owner_id", ownerId);

      const propertyIds = (props ?? []).map((p) => p.id);

      // Step 2 — get bookings only for those properties
      const { data: bookings } =
        propertyIds.length > 0
          ? await supabase
              .from("Booking")
              .select("id, guestCount")
              .in("propertyId", propertyIds)
          : { data: [] };

      const bookingIds = (bookings ?? []).map((b) => b.id);

      // Step 3 — get payments only for those bookings
      const { data: payments } =
        bookingIds.length > 0
          ? await supabase
              .from("Payment")
              .select("amount")
              .eq("status", "PAID")
              .in("bookingId", bookingIds)
          : { data: [] };

      const revenue =
        payments?.reduce((sum, p) => sum + Number(p.amount), 0) || 0;

      // Active guests — count bookings currently checked in
      const { count: activeGuests } =
        propertyIds.length > 0
          ? await supabase
              .from("Booking")
              .select("*", { count: "exact", head: true })
              .in("propertyId", propertyIds)
              .eq("status", "CHECKED_IN")
          : { count: 0 };

      setStats({
        properties: propertyIds.length,
        bookings: bookings?.length || 0,
        guests: activeGuests || 0,
        revenue,
        loading: false,
      });
    }
    loadStats();
  }, []);

  const cards: { label: string; value: string | number; icon: LucideIcon; tone: string }[] = [
    { label: "Properties", value: stats.properties, icon: House, tone: "var(--violet)" },
    { label: "Total bookings", value: stats.bookings, icon: CalendarDays, tone: "var(--rausch)" },
    {
      label: "Revenue collected",
      value: `₱${stats.revenue.toLocaleString("en-PH")}`,
      icon: Wallet,
      tone: "var(--green)",
    },
    { label: "Guests checked in", value: stats.guests, icon: Users, tone: "var(--amber)" },
  ];

  const actions = [
    { label: "Add property", href: "/dashboard/properties", icon: Plus },
    { label: "New booking", href: "/dashboard/bookings", icon: Plus },
    { label: "Sync iCal", href: "/dashboard/ical", icon: RefreshCw },
  ].filter(
    (a) =>
      canAccess(user?.role, a.href) &&
      (icalEnabled || a.href !== "/dashboard/ical")
  );

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-7">
        <h1 className="mb-1 text-2xl font-bold tracking-tight">
          Good {getGreeting()}, {user?.name?.split(" ")[0] ?? "there"}
        </h1>
        <p className="text-sm text-[var(--brand-text-muted)]">
          Here&apos;s what&apos;s happening with your properties today.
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
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--rausch)] px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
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
