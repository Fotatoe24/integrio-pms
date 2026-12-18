"use client";
// Client-side paging for long lists: usePagination slices the rows and
// <Pagination> renders the controls under the list.
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export const PAGE_SIZES = [10, 25, 50];

/**
 * Pages through `items`. Goes back to page 1 whenever `resetKey` changes
 * (pass the current filters/search so a new filter starts at the top).
 */
export function usePagination<T>(items: T[], resetKey = "", initialSize = 10) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialSize);
  const [lastKey, setLastKey] = useState(resetKey);

  if (resetKey !== lastKey) {
    setLastKey(resetKey);
    setPage(1);
  }

  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, pageCount);
  const start = (current - 1) * pageSize;

  return {
    pageItems: items.slice(start, start + pageSize),
    page: current,
    pageCount,
    pageSize,
    total: items.length,
    start,
    setPage,
    setPageSize: (n: number) => {
      setPageSize(n);
      setPage(1);
    },
  };
}

type Pager = ReturnType<typeof usePagination>;

function pageNumbers(page: number, count: number): (number | "…")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const set = new Set([1, count, page - 1, page, page + 1]);
  const nums = [...set].filter((n) => n >= 1 && n <= count).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

export function Pagination({
  pager,
  noun = "items",
  className,
}: {
  pager: Pick<Pager, "page" | "pageCount" | "pageSize" | "total" | "start" | "setPage" | "setPageSize">;
  noun?: string;
  className?: string;
}) {
  const { page, pageCount, pageSize, total, start, setPage, setPageSize } = pager;
  if (total <= PAGE_SIZES[0]) return null;

  const go = (n: number) => {
    setPage(n);
    // Bring the top of the list back into view on phones.
    if (typeof window !== "undefined" && window.scrollY > 300) window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const btn =
    "grid h-9 min-w-9 place-items-center rounded-lg px-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <nav
      aria-label="Pagination"
      className={cn(
        "mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--brand-text-muted)]",
        className
      )}
    >
      <p>
        Showing <b className="text-[var(--brand-text)]">{start + 1}</b>–
        <b className="text-[var(--brand-text)]">{Math.min(start + pageSize, total)}</b> of{" "}
        <b className="text-[var(--brand-text)]">{total}</b> {noun}
      </p>

      <div className="flex items-center gap-1">
        <button
          type="button"
          className={cn(btn, "hover:bg-[var(--bg-2)]")}
          onClick={() => go(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
        </button>
        {pageNumbers(page, pageCount).map((n, i) =>
          n === "…" ? (
            <span key={`gap-${i}`} className="px-1">
              …
            </span>
          ) : (
            <button
              key={n}
              type="button"
              onClick={() => go(n)}
              aria-current={n === page ? "page" : undefined}
              className={cn(
                btn,
                n === page
                  ? "bg-[var(--brand-primary)] text-white"
                  : "text-[var(--brand-text)] hover:bg-[var(--bg-2)]"
              )}
            >
              {n}
            </button>
          )
        )}
        <button
          type="button"
          className={cn(btn, "hover:bg-[var(--bg-2)]")}
          onClick={() => go(page + 1)}
          disabled={page >= pageCount}
          aria-label="Next page"
        >
          <ChevronRight size={16} />
        </button>
      </div>

      <label className="flex items-center gap-2">
        Per page
        <select
          value={pageSize}
          onChange={(e) => setPageSize(Number(e.target.value))}
          className="rounded-lg border border-[var(--brand-border)] bg-[var(--brand-surface)] px-2 py-1.5 text-[var(--brand-text)]"
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
    </nav>
  );
}
