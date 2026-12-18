"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  ClipboardCheck,
  CreditCard,
  Flag,
  HandCoins,
  LayoutGrid,
  LogOut,
  Moon,
  NotebookTabs,
  Receipt,
  Settings,
  Sun,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { OwnerDataProvider, useOwnerData } from "./OwnerDataContext";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; icon: LucideIcon };

// Grouped so the most-used, day-to-day views come first.
const NAV_ITEMS: NavItem[] = [
  { href: "/owner", label: "Overview", icon: LayoutGrid },
  { href: "/owner/redflags", label: "Red flags", icon: Flag },
  { href: "/owner/bookings", label: "Bookings", icon: NotebookTabs },
  { href: "/owner/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/owner/payments", label: "Payments", icon: CreditCard },
  { href: "/owner/expenses", label: "Expenses", icon: Wallet },
  { href: "/owner/expense-requests", label: "Expense requests", icon: HandCoins },
  { href: "/owner/bills", label: "Bills", icon: Receipt },
  { href: "/owner/checklist", label: "Checklist", icon: ClipboardCheck },
  { href: "/owner/employees", label: "Employees", icon: Users },
  { href: "/owner/receivers", label: "Receivers", icon: UserRound },
];

function isActive(pathname: string, href: string) {
  if (href === "/owner") return pathname === "/owner";
  return pathname === href || pathname.startsWith(href + "/");
}

function OwnerChrome({ children }: { children: React.ReactNode }) {
  const { user, loading, theme, toggleTheme, flags, flagsLoading, logout } =
    useOwnerData();
  const pathname = usePathname() ?? "/owner";

  if (!user) return null;

  const dangerFlags = flags.filter((f) => f.severity === "danger").length;
  const current = NAV_ITEMS.find((i) => isActive(pathname, i.href));

  return (
    <div className="min-h-screen bg-[var(--brand-bg)] text-[var(--brand-text)] transition-colors">
      {/* Header */}
      <header className="nav-in-owner gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* eslint-disable @next/next/no-img-element */}
          <img
            src="/blacklogo.png"
            alt="Integrio"
            className="block h-auto w-20 dark:hidden"
          />
          <img
            src="/darktrans.png"
            alt="Integrio"
            className="hidden h-auto w-20 dark:block"
          />
          {/* eslint-enable @next/next/no-img-element */}

          {!flagsLoading && flags.length > 0 && (
            <Link
              href="/owner/redflags"
              className={cn(
                "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold",
                dangerFlags > 0
                  ? "bg-[var(--danger)]/15 text-[var(--danger)]"
                  : "bg-[var(--amber)]/15 text-[var(--amber)]"
              )}
            >
              <Flag size={13} />
              {flags.length} flag{flags.length === 1 ? "" : "s"}
            </Link>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="mr-1 hidden max-w-[16ch] truncate text-sm sm:block">
            {user.name}
          </span>
          <button
            type="button"
            onClick={toggleTheme}
            className="icon-btn-owner"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <Link
            href="/settings"
            className="icon-btn-owner"
            aria-label="Settings"
            title="Settings"
          >
            <Settings size={17} />
          </Link>
          <button
            type="button"
            onClick={logout}
            className="btn-owner ghost-owner inline-flex items-center gap-1.5"
          >
            <LogOut size={15} />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-[1120px] px-4 pb-20 pt-6 sm:px-6 sm:pt-8">
        <div className="mb-5">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
            Owner dashboard
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">
            {current?.label ?? "Overview"}
          </h1>
        </div>

        {/* Section tabs: one scrollable row on small screens */}
        <nav
          aria-label="Owner sections"
          className="-mx-4 mb-6 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0"
        >
          <ul className="flex w-max gap-1 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-1 sm:w-auto sm:flex-wrap">
            {NAV_ITEMS.map((item) => {
              const active = current?.href === item.href;
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-[13.5px] font-semibold transition-colors",
                      active
                        ? "bg-[var(--brand-accent)]/12 text-[var(--brand-accent)]"
                        : "text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] hover:text-[var(--brand-text)]"
                    )}
                  >
                    <Icon size={15} />
                    {item.label}
                    {item.href === "/owner/redflags" && flags.length > 0 && (
                      <span className="min-w-4 rounded-full bg-[var(--danger)] px-1.5 text-center text-[10px] font-bold text-white">
                        {flags.length}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {loading ? <OwnerSkeleton /> : children}
      </div>
    </div>
  );
}

function OwnerSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-2xl bg-[var(--brand-surface)]" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl bg-[var(--brand-surface)]" />
    </div>
  );
}

export default function OwnerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <OwnerDataProvider>
      <OwnerChrome>{children}</OwnerChrome>
    </OwnerDataProvider>
  );
}
