"use client";
// The signed-in app frame: sidebar navigation (a drawer on phones), a top
// bar, and the user menu. Every role uses it; app-nav.ts decides the links.
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, Moon, Settings, Sun, X } from "lucide-react";
import { getCurrentUser, logout, useCurrentUser } from "@/lib/session";
import { canAccess, isOwnerRole, roleLabel } from "@/lib/roles";
import { useTheme } from "@/contexts/ThemeContext";
import { useAccountSettings } from "@/lib/features";
import { cn } from "@/lib/utils";
import { isActive, navFor, titleFor } from "./app-nav";
import { Avatar } from "./Avatar";

function useRedFlagCount(enabled: boolean) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/owner/redflags")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.flags) setCount(d.flags.length);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return count;
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const user = useCurrentUser();
  const { resolvedTheme, setTheme } = useTheme();
  // Feature links (iCal, add-ons) appear only once the account is known to have them.
  const { isOn } = useAccountSettings();
  const [open, setOpen] = useState(false);
  const flagCount = useRedFlagCount(isOwnerRole(user?.role));

  useEffect(() => {
    if (!getCurrentUser()) router.replace("/login");
  }, [router]);

  // Close the drawer on navigation and with Escape.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset on route change
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const sections = navFor(user?.role)
    .map((s) => ({
      ...s,
      items: s.items.filter(
        (i) => canAccess(user?.role, i.href) && (!i.feature || isOn(i.feature))
      ),
    }))
    .filter((s) => s.items.length > 0);

  const allItems = sections.flatMap((s) => s.items);
  const activeHref = allItems
    .filter((i) => isActive(pathname, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const title = titleFor(pathname, sections);

  const today = new Date().toLocaleDateString("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <div className="flex min-h-screen bg-[var(--brand-bg)] text-[var(--brand-text)]">
      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={cn(
          "fixed inset-0 z-40 bg-black/50 transition-opacity lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      <aside
        id="app-sidebar"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-[var(--sidebar)] text-white shadow-xl transition-transform duration-300 ease-out lg:translate-x-0 lg:shadow-none",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/darktrans.png" alt="Integrio" className="h-9 w-auto" />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="grid size-8 place-items-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Main">
          {sections.map((section, i) => (
            <div key={section.title ?? i} className="mb-4">
              {section.title && (
                <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-white/35">
                  {section.title}
                </p>
              )}
              <ul className="flex flex-col gap-0.5">
                {section.items.map((item) => {
                  const active = item.href === activeHref;
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                          active
                            ? "bg-white/10 text-white"
                            : "text-white/60 hover:bg-white/5 hover:text-white"
                        )}
                      >
                        {active && (
                          <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-[var(--teal)]" />
                        )}
                        <Icon size={17} className={active ? "text-[var(--teal)]" : undefined} />
                        <span className="flex-1">{item.label}</span>
                        {item.flags && flagCount > 0 && (
                          <span className="min-w-5 rounded-full bg-[var(--danger)] px-1.5 text-center text-[11px] font-bold leading-5 text-white">
                            {flagCount}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-3">
          {canAccess(user?.role, "/settings") && (
          <Link
            href="/settings"
            aria-current={pathname === "/settings" ? "page" : undefined}
            className={cn(
              "mb-2 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              pathname === "/settings"
                ? "bg-white/10 text-white"
                : "text-white/60 hover:bg-white/5 hover:text-white"
            )}
          >
            <Settings size={17} />
            Settings
          </Link>
          )}
          <div
            className={cn(
              "flex items-center gap-1 rounded-lg p-1.5 transition-colors",
              pathname === "/profile" ? "bg-white/15" : "bg-white/5"
            )}
          >
            <Link
              href="/profile"
              aria-current={pathname === "/profile" ? "page" : undefined}
              title="Your profile"
              className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 hover:bg-white/5"
            >
              <Avatar name={user?.name} url={user?.avatarUrl} color={user?.avatarColor} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{user?.name ?? " "}</span>
                <span className="block truncate text-xs text-white/50">View profile · {roleLabel(user?.role)}</span>
              </span>
            </Link>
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

      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:ml-64">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-[var(--brand-border)] bg-[var(--nav-bg)] px-4 backdrop-blur lg:h-16 lg:px-8">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="-ml-1 grid size-9 place-items-center rounded-lg hover:bg-[var(--bg-2)] lg:hidden"
            aria-label="Open menu"
            aria-controls="app-sidebar"
            aria-expanded={open}
          >
            <Menu size={20} />
          </button>
          <p className="flex-1 truncate text-base font-bold lg:text-sm lg:font-semibold lg:text-[var(--brand-text-muted)]">
            {title}
          </p>
          <span className="hidden text-sm text-[var(--brand-text-muted)] sm:block">{today}</span>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            className="grid size-9 place-items-center rounded-lg border border-[var(--brand-border)] text-[var(--brand-text-muted)] transition-colors hover:text-[var(--brand-text)]"
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <Link href="/profile" aria-label="Your profile" title="Your profile" className="rounded-full ring-2 ring-transparent transition hover:ring-[var(--brand-accent)]/40">
            <Avatar name={user?.name} url={user?.avatarUrl} color={user?.avatarColor} size={34} />
          </Link>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          {children}
        </main>
      </div>
    </div>
  );
}
