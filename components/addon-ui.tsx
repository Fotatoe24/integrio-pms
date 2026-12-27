"use client";
// Shared building blocks for the add-on pages (Restaurant POS, Banquets, Inventory).
import { useEffect, useRef } from "react";
import { PlugZap, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccountSettings } from "@/lib/features";
import { ACCOUNT_FEATURES, type AccountFeature } from "@/lib/account-features";
import { Skeleton, SkeletonList, SkeletonStats } from "@/components/ui/Skeleton";

/* ── Page frame ────────────────────────────────────────────────── */

/**
 * Title bar plus the page, once the account's settings are known. Shows a
 * notice instead when the feature is switched off for the account.
 */
export function AddonPage({
  feature,
  title,
  subtitle,
  actions,
  children,
}: {
  feature: AccountFeature;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { settings, isOn } = useAccountSettings();

  if (!settings) {
    return (
      <div>
        <Skeleton className="mb-2 h-8 w-56" />
        <Skeleton className="mb-6 h-4 w-80 max-w-full" />
        <SkeletonStats />
        <SkeletonList rows={4} />
      </div>
    );
  }
  if (!isOn(feature)) return <FeatureOffNotice feature={feature} />;

  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} actions={actions} />
      {children}
    </div>
  );
}

/** The title row every page starts with: heading, one line of context, actions on the right. */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-[var(--brand-text-muted)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A tinted notice inside a page: info, warn (needs attention), ok or bad. */
export function Notice({
  tone = "info",
  className,
  role,
  children,
}: {
  tone?: "info" | "warn" | "ok" | "bad";
  className?: string;
  /** Defaults to "alert" for tone "bad"; pass "none" for a quiet one. */
  role?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={role === "none" ? undefined : role ?? (tone === "bad" ? "alert" : undefined)}
      className={cn("mb-4 rounded-xl border px-4 py-3 text-sm", className)}
      style={{ background: `var(--${tone}-bg)`, borderColor: `var(--${tone}-line)`, color: `var(--${tone}-ink)` }}
    >
      {children}
    </div>
  );
}

/** Pill-shaped filter buttons; the chosen one is filled. Scrolls sideways on a phone. */
export function FilterChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap" data-dense>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-10 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-semibold transition-colors sm:h-8 sm:px-3.5 sm:text-xs",
              on
                ? "border-transparent bg-[var(--brand-primary)] text-white"
                : "border-[var(--line-2)] bg-[var(--brand-surface)] text-[var(--brand-text-muted)] hover:border-[var(--brand-accent)]"
            )}
          >
            {o.label}
            {o.count !== undefined && <span className="ml-1.5 opacity-70">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function FeatureOffNotice({ feature }: { feature: AccountFeature }) {
  const label = ACCOUNT_FEATURES[feature].label;
  return (
    <div className="mx-auto mt-6 max-w-xl rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-8 text-center">
      <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-[var(--bg-2)] text-[var(--brand-text-muted)]">
        <PlugZap size={22} />
      </span>
      <h1 className="mb-1.5 text-lg font-bold">{label} isn&apos;t turned on</h1>
      <p className="text-sm text-[var(--brand-text-muted)]">
        Ask the Integrio team to switch it on for your account.
      </p>
    </div>
  );
}

/* ── Surfaces ──────────────────────────────────────────────────── */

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

export function Stat({
  label,
  value,
  note,
  tone = "var(--brand-accent)",
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: string;
}) {
  return (
    <Card className="p-4 sm:p-5">
      <p className="text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">{label}</p>
      <p className="mt-1.5 truncate text-2xl font-extrabold tracking-tight" style={{ color: tone }}>
        {value}
      </p>
      {note && <p className="mt-0.5 truncate text-xs text-[var(--brand-text-muted)]">{note}</p>}
    </Card>
  );
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="px-6 py-12 text-center">
      {icon && (
        <span className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl bg-[var(--bg-2)] text-[var(--brand-text-muted)]">
          {icon}
        </span>
      )}
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-[var(--brand-text-muted)]">{children}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/10 px-4 py-3 text-sm text-[var(--danger)]"
    >
      <span className="flex-1">{message}</span>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** A failed load, with a way to try again. `stale`: older data is still on screen. */
export function LoadError({ what, stale, onRetry }: { what: string; stale?: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/10 px-4 py-3 text-sm text-[var(--danger)]"
    >
      <span className="flex-1">
        {stale ? `Couldn't refresh ${what}. Showing the last copy.` : `Couldn't load ${what}.`} Check your connection, then retry.
      </span>
      <Btn onClick={onRetry} className="sm:h-9">
        <RefreshCw size={14} aria-hidden /> Retry
      </Btn>
    </div>
  );
}

/* ── Form controls ─────────────────────────────────────────────── */

export const inputClass =
  "w-full rounded-xl border border-[var(--line-2)] bg-[var(--brand-surface)] px-3 py-2.5 text-sm text-[var(--brand-text)] outline-none transition-colors placeholder:text-[var(--brand-text-muted)] focus:border-[var(--brand-accent)] disabled:opacity-60 min-h-11 sm:min-h-10";

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-[var(--brand-text-muted)]">{hint}</span>}
    </label>
  );
}

const BTN_VARIANTS = {
  primary: "bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)] border-transparent",
  accent: "bg-[var(--brand-accent)] text-white hover:bg-[var(--teal-hover)] border-transparent",
  ghost:
    "bg-[var(--brand-surface)] text-[var(--brand-text)] border-[var(--line-2)] hover:border-[var(--brand-accent)]",
  danger: "bg-[var(--brand-surface)] text-[var(--danger)] border-[var(--danger)]/40 hover:bg-[var(--danger)]/10",
};

export function Btn({
  variant = "ghost",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BTN_VARIANTS;
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-xl border font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-8 px-3 text-xs" : "h-11 px-4 text-sm sm:h-10",
        BTN_VARIANTS[variant],
        className
      )}
    />
  );
}

const PILL_TONES: Record<string, string> = {
  amber: "bg-[var(--amber)]/15 text-[var(--amber)]",
  green: "bg-[var(--green)]/14 text-[var(--green)]",
  gray: "bg-[var(--bg-2)] text-[var(--gray)]",
  blue: "bg-[var(--blue)]/14 text-[var(--blue)]",
  accent: "bg-[var(--brand-accent)]/15 text-[var(--brand-accent)]",
  danger: "bg-[var(--danger)]/14 text-[var(--danger)]",
  teal: "bg-[var(--teal)]/15 text-[var(--teal)]",
  violet: "bg-[var(--violet)]/15 text-[var(--violet)]",
};

export type PillTone = keyof typeof PILL_TONES;

export function Pill({ tone = "gray", children }: { tone?: keyof typeof PILL_TONES; children: React.ReactNode }) {
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold", PILL_TONES[tone])}>
      {children}
    </span>
  );
}

/** A dialog that closes with Escape or a click on the backdrop. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  error,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  /** Shown inside the dialog, since the page's own banner is behind it. */
  error?: string;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Move focus into the dialog when it opens and back where it was when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl outline-none bg-[var(--brand-surface)] shadow-[var(--shadow)] sm:rounded-2xl",
          wide ? "sm:max-w-2xl" : "sm:max-w-md"
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--brand-border)] px-5 py-4">
          <h2 className="text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-11 place-items-center rounded-lg text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] sm:size-8"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && <ErrorBanner message={error} />}
          {children}
        </div>
        {footer && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--brand-border)] px-5 py-3">{footer}</div>
        )}
      </div>
    </div>
  );
}

/* ── Data helpers ──────────────────────────────────────────────── */

/** A failed add-on API call: the server's message, plus its status and body. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public data: Record<string, unknown>
  ) {
    super(message);
  }
}

/** fetch() for the add-on APIs: JSON in and out, throws an ApiError with the server's message. */
export async function apiJson<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    cache: "no-store",
    ...rest,
    headers: { "Content-Type": "application/json", ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status, data);
  return data as T;
}

const pesoFormat = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
/** ₱1,234.00 */
export function formatPeso(n: number | string | null | undefined) {
  return pesoFormat.format(Number(n || 0));
}

export const PAYMENT_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "GCASH", label: "GCash" },
  { value: "MAYA", label: "Maya" },
  { value: "BANK", label: "Bank transfer" },
  { value: "CARD", label: "Card" },
] as const;

export function methodLabel(value: string | null | undefined) {
  return PAYMENT_METHODS.find((m) => m.value === value)?.label ?? value ?? "—";
}
