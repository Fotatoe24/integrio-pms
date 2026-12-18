"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  ChartColumn,
  House,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  NotebookTabs,
  RefreshCw,
  Settings,
  Sun,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { getCurrentUser, logout, useCurrentUser } from "@/lib/session";
import { canAccess, roleLabel } from "@/lib/roles";
import { useTheme } from "@/contexts/ThemeContext";
import { useAccountSettings } from "@/lib/features";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV_SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: "Operations",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutGrid },
      { href: "/dashboard/bookings", label: "Bookings", icon: NotebookTabs },
      { href: "/dashboard/calendar", label: "Calendar", icon: CalendarDays },
      { href: "/dashboard/guests", label: "Guests", icon: Users },
      { href: "/dashboard/properties", label: "Properties", icon: House },
    ],
  },
  {
    title: "Business",
    items: [
      { href: "/dashboard/financials", label: "Financials", icon: Wallet },
      { href: "/dashboard/reports", label: "Reports", icon: ChartColumn },
      { href: "/dashboard/ical", label: "iCal Sync", icon: RefreshCw },
    ],
  },
];

const ALL_ITEMS = NAV_SECTIONS.flatMap((s) => s.items);

function isActive(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === "/dashboard";
  return pathname === href || pathname.startsWith(href + "/");
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "/dashboard";
  const user = useCurrentUser();
  const { resolvedTheme, setTheme } = useTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { icalEnabled } = useAccountSettings();

  useEffect(() => {
    if (!getCurrentUser()) router.replace("/login");
  }, [router]);

  // Close the mobile drawer with Escape.
  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  // Only show links the signed-in role can open; the rest would just
  // bounce back here via proxy.ts.
  const sections = NAV_SECTIONS.map((s) => ({
    ...s,
    items: s.items.filter(
      (i) =>
        (!user || canAccess(user.role, i.href)) &&
        (icalEnabled || i.href !== "/dashboard/ical")
    ),
  })).filter((s) => s.items.length > 0);

  const current = ALL_ITEMS.filter((i) => isActive(pathname, i.href)).sort(
    (a, b) => b.href.length - a.href.length
  )[0];
  const title = current?.label ?? "Dashboard";

  const today = new Date().toLocaleDateString("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="flex min-h-screen bg-[var(--brand-bg)] text-[var(--brand-text)]">
      {/* Mobile overlay */}
      <div
        aria-hidden
        onClick={() => setSidebarOpen(false)}
        className={cn(
          "fixed inset-0 z-40 bg-black/50 transition-opacity md:hidden",
          sidebarOpen ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      {/* Sidebar */}
      <aside
        id="dashboard-sidebar"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-[var(--sidebar)] text-white shadow-xl transition-transform duration-300 ease-out",
          "md:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/darktrans.png" alt="Integrio" className="h-auto w-36" />
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="grid size-8 place-items-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white md:hidden"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Main">
          {sections.map((section) => (
            <div key={section.title} className="mb-5">
              <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-white/35">
                {section.title}
              </p>
              <ul className="flex flex-col gap-0.5">
                {section.items.map((item) => {
                  const active = current?.href === item.href;
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={() => setSidebarOpen(false)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                          active
                            ? "bg-[var(--brand-accent)]/15 text-white"
                            : "text-white/60 hover:bg-white/5 hover:text-white"
                        )}
                      >
                        {active && (
                          <span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-[var(--brand-accent)]" />
                        )}
                        <Icon
                          size={18}
                          className={active ? "text-[var(--brand-accent)]" : undefined}
                        />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-3">
          <Link
            href="/settings"
            className="mb-2 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Settings size={18} />
            Settings
          </Link>
          <div className="flex items-center gap-3 rounded-lg bg-white/5 p-2.5">
            <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-[image:var(--brand-gradient)] text-sm font-bold">
              {user?.name?.charAt(0).toUpperCase() ?? "·"}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{user?.name ?? " "}</p>
              <p className="truncate text-xs text-white/45">{roleLabel(user?.role)}</p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="grid size-8 shrink-0 place-items-center rounded-lg text-white/50 transition-colors hover:bg-[var(--danger)]/20 hover:text-[var(--danger)]"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col md:ml-64">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-[var(--brand-border)] bg-[var(--nav-bg)] px-4 backdrop-blur md:px-7">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="grid size-9 place-items-center rounded-lg hover:bg-[var(--bg-2)] md:hidden"
            aria-label="Open menu"
            aria-controls="dashboard-sidebar"
            aria-expanded={sidebarOpen}
          >
            <Menu size={20} />
          </button>

          <p className="flex-1 truncate text-[17px] font-bold">{title}</p>

          <span className="hidden text-sm text-[var(--brand-text-muted)] sm:block">
            {today}
          </span>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            className="grid size-9 place-items-center rounded-lg border border-[var(--brand-border)] text-[var(--brand-text-muted)] transition-colors hover:text-[var(--brand-text)]"
            aria-label={
              resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"
            }
          >
            {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </header>

        <main className="flex-1 p-4 md:p-7">{children}</main>
      </div>
    </div>
  );
}
