"use client";
// Small presentational pieces shared by the admin pages.
import { cn } from "@/lib/utils";
import { readCache, writeCache } from "@/lib/cache";
import { useCallback, useEffect, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { Btn, Modal } from "@/components/addon-ui";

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

/** A feature switch with its name beside it: wraps on any screen width. */
export function FeatureToggle({
  checked,
  onChange,
  name,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  /** Visible short name, e.g. "POS". */
  name: string;
  /** Accessible name, e.g. "Restaurant POS for James". */
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border pl-1.5 pr-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked
          ? "border-[var(--brand-accent)]/45 bg-[var(--brand-accent)]/12 text-[var(--brand-text)]"
          : "border-[var(--brand-border)] text-[var(--brand-text-muted)] hover:border-[var(--line-2)] hover:text-[var(--brand-text)]"
      )}
    >
      <span
        aria-hidden
        className={cn(
          "relative h-4 w-7 shrink-0 rounded-full transition-colors",
          checked ? "bg-[var(--brand-accent)]" : "bg-[var(--line-2)]"
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-3 rounded-full bg-white shadow transition-[left]",
            checked ? "left-[14px]" : "left-0.5"
          )}
        />
      </span>
      {name}
    </button>
  );
}

/** Filter chips with counts: All 3 · Active 2 · Suspended 1. */
export function FilterChips<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; count?: number }[];
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors",
            value === o.value
              ? "border-[var(--brand-accent)] bg-[var(--brand-accent)]/12 text-[var(--brand-text)]"
              : "border-[var(--brand-border)] text-[var(--brand-text-muted)] hover:text-[var(--brand-text)]"
          )}
        >
          {o.label}
          {o.count !== undefined && (
            <span className="rounded-full bg-[var(--bg-2)] px-1.5 text-xs tabular-nums">{o.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/** A short confirmation that fades after a few seconds. */
export function useToast() {
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "error"; key: number } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  const show = useCallback((text: string, tone: "ok" | "error" = "ok") => setMsg({ text, tone, key: Date.now() }), []);
  const node = (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-[110] flex justify-center px-4">
      {msg && (
        <div
          key={msg.key}
          role="status"
          className={cn(
            "pointer-events-auto flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-[var(--shadow)]",
            msg.tone === "ok" ? "bg-[var(--navy)]" : "bg-[var(--danger)]"
          )}
        >
          {msg.tone === "ok" ? <Check size={16} /> : <TriangleAlert size={16} />}
          {msg.text}
        </div>
      )}
    </div>
  );
  return { show, node };
}

/** In-app replacement for window.confirm. */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn variant={danger ? "danger" : "primary"} disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Btn>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-[var(--brand-text-muted)]">{body}</div>
    </Modal>
  );
}
