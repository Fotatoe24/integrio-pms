"use client";
// Small presentational pieces shared by the admin pages.
import { cn } from "@/lib/utils";
import { readCache, writeCache } from "@/lib/cache";

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] shadow-[var(--shadow-s)]",
        className
      )}
    >
      {children}
    </section>
  );
}

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-[var(--brand-text-muted)]">{subtitle}</p>}
    </div>
  );
}

const STATUS_TONES: Record<string, string> = {
  active: "bg-[var(--green)]/13 text-[var(--green)]",
  invited: "bg-[var(--amber)]/15 text-[var(--amber)]",
  revoked: "bg-[var(--danger)]/14 text-[var(--danger)]",
  suspended: "bg-[var(--danger)]/14 text-[var(--danger)]",
};

export function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-block rounded-full px-2.5 py-0.5 text-xs font-bold capitalize",
        STATUS_TONES[status] ?? "bg-[var(--bg-2)] text-[var(--gray)]"
      )}
    >
      {status}
    </span>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-[var(--brand-accent)]" : "bg-[var(--line-2)]"
      )}
    >
      <span
        className={cn(
          "absolute top-[3px] size-[18px] rounded-full bg-white shadow transition-[left]",
          checked ? "left-[23px]" : "left-[3px]"
        )}
      />
    </button>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mb-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/10 px-4 py-3 text-sm text-[var(--danger)]"
    >
      {message}
    </div>
  );
}

export async function adminFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  // Remember reads so the page can paint them instantly next time.
  if (!init?.method || init.method === "GET") writeCache(`admin:${url}`, json);
  return json as T;
}

/** The last successful GET of `url` in this tab, if any. */
export function adminCached<T>(url: string): T | undefined {
  return readCache<T>(`admin:${url}`);
}

export function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
}
