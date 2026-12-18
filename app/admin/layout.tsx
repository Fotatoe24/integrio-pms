"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  LayoutGrid,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Users,
  type LucideIcon,
} from "lucide-react";
import { logout, requireRole, type IntegrioUser } from "@/lib/session";
import { useTheme } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/admin", label: "Overview", icon: LayoutGrid },
  { href: "/admin/accounts", label: "Accounts", icon: Building2 },
  { href: "/admin/users", label: "Users", icon: Users },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? "/admin";
  const { resolvedTheme, setTheme } = useTheme();
  const [user, setUser] = useState<IntegrioUser | null>(null);

  useEffect(() => {
    document.title = "Admin — Integrio";
    const u = requireRole(["SUPER_ADMIN"], router);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads localStorage once on mount
    if (u) setUser(u);
  }, [router]);

  if (!user) return null;

  return (
    <div className="min-h-screen bg-[var(--brand-bg)] text-[var(--brand-text)]">
      <header className="nav-in-owner gap-3">
        <div className="flex items-center gap-3">
          {/* eslint-disable @next/next/no-img-element */}
          <img src="/blacklogo.png" alt="Integrio" className="block h-auto w-20 dark:hidden" />
          <img src="/darktrans.png" alt="Integrio" className="hidden h-auto w-20 dark:block" />
          {/* eslint-enable @next/next/no-img-element */}
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--violet)]/15 px-3 py-1 text-xs font-bold text-[var(--violet)]">
            <ShieldCheck size={13} />
            Platform admin
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="mr-1 hidden text-sm sm:block">{user.name}</span>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            className="icon-btn-owner"
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button type="button" onClick={logout} className="btn-owner ghost-owner">
            <LogOut size={15} />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-[1180px] px-4 pb-20 pt-6 sm:px-6 sm:pt-8">
        <nav aria-label="Admin sections" className="mb-6">
          <ul className="flex w-max gap-1 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-1">
            {NAV.map((item) => {
              const active =
                item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13.5px] font-semibold transition-colors",
                      active
                        ? "bg-[var(--brand-accent)]/12 text-[var(--brand-accent)]"
                        : "text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] hover:text-[var(--brand-text)]"
                    )}
                  >
                    <Icon size={15} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {children}
      </div>
    </div>
  );
}
