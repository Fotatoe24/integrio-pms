// Placeholder shapes shown while data loads, so the page keeps its layout
// instead of flashing "Loading…" text.
import { cn } from "@/lib/utils";

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div
      aria-hidden
      className={cn("animate-pulse rounded-lg bg-[var(--line)] dark:bg-white/10", className)}
      style={style}
    />
  );
}

function Busy({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={className}>
      {children}
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** A row of stat cards. */
export function SkeletonStats({ count = 4 }: { count?: number }) {
  return (
    <Busy label="Loading" className="mb-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-2xl bg-[var(--brand-surface)] p-5 shadow-sm">
          <Skeleton className="mb-4 size-8 rounded-lg" />
          <Skeleton className="mb-2 h-6 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </Busy>
  );
}

/** Stacked cards, like the bookings or payments list. */
export function SkeletonList({ rows = 5, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <Busy label={label} className="flex flex-col gap-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 rounded-2xl bg-[var(--brand-surface)] p-5 shadow-sm">
          <Skeleton className="size-11 shrink-0 rounded-xl" />
          <div className="flex-1">
            <Skeleton className="mb-2 h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="hidden h-7 w-20 rounded-full sm:block" />
        </div>
      ))}
    </Busy>
  );
}

/** A table with a header row. */
export function SkeletonTable({ rows = 6, cols = 5, label = "Loading" }: { rows?: number; cols?: number; label?: string }) {
  return (
    <Busy label={label} className="overflow-hidden rounded-2xl bg-[var(--brand-surface)] shadow-sm">
      <div className="flex gap-4 border-b border-[var(--brand-border)] px-5 py-4">
        {Array.from({ length: cols }).map((_, c) => (
          <Skeleton key={c} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4 border-b border-[var(--brand-border)] px-5 py-4 last:border-0">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className={cn("h-4 flex-1", c === 0 && "flex-[1.5]")} />
          ))}
        </div>
      ))}
    </Busy>
  );
}

/** A grid of tall cards, like properties. */
export function SkeletonCards({ count = 3, label = "Loading" }: { count?: number; label?: string }) {
  return (
    <Busy label={label} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl bg-[var(--brand-surface)] shadow-sm">
          <Skeleton className="h-20 rounded-none" />
          <div className="p-5">
            <Skeleton className="mb-3 h-3 w-1/2" />
            <Skeleton className="mb-5 h-9 w-full" />
            <Skeleton className="mb-3 h-3 w-1/3" />
            <Skeleton className="h-9 w-full" />
          </div>
        </div>
      ))}
    </Busy>
  );
}

/** A chart-sized block. */
export function SkeletonChart({ count = 1 }: { count?: number }) {
  return (
    <Busy label="Loading" className="flex flex-col gap-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-2xl bg-[var(--brand-surface)] p-6 shadow-sm">
          <Skeleton className="mb-6 h-4 w-40" />
          <Skeleton className="h-56 w-full" />
        </div>
      ))}
    </Busy>
  );
}

/** Generic page placeholder used by route-level loading.tsx files. */
export function PageSkeleton() {
  return (
    <div>
      <Skeleton className="mb-2 h-7 w-48" />
      <Skeleton className="mb-6 h-4 w-72" />
      <SkeletonStats />
      <SkeletonList rows={4} />
    </div>
  );
}
