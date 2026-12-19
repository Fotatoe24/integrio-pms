"use client";
// Income split by where it came from (rooms, restaurant, banquets) for a
// chosen period. Restaurant and banquets only appear when the account has
// those add-ons on.
import { useState } from "react";
import { formatPeso } from "@/components/addon-ui";
import {
  INCOME_PERIODS,
  INCOME_SOURCES,
  inPeriod,
  totalsBySource,
  type IncomePeriod,
  type IncomeRow,
  type IncomeSource,
} from "@/lib/income";
import { cn } from "@/lib/utils";

export interface IncomeData {
  today: string;
  rows: IncomeRow[];
  pos: boolean;
  banquet: boolean;
}

export function shownSources(income: Pick<IncomeData, "pos" | "banquet">): IncomeSource[] {
  return ["rooms", ...(income.pos ? (["pos"] as const) : []), ...(income.banquet ? (["banquet"] as const) : [])];
}

export function PeriodChips({ value, onChange }: { value: IncomePeriod; onChange: (p: IncomePeriod) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Period">
      {INCOME_PERIODS.map((p) => (
        <button
          key={p.id}
          type="button"
          role="tab"
          aria-selected={value === p.id}
          onClick={() => onChange(p.id)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-bold",
            value === p.id
              ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
              : "border-[var(--line)] text-[var(--brand-text-muted)] hover:text-[var(--brand-text)]"
          )}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

// One column per card (sources plus the total), written out for Tailwind.
const GRID: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
};

export function IncomeBySource({ income }: { income: IncomeData }) {
  const [period, setPeriod] = useState<IncomePeriod>("this-month");
  const sources = shownSources(income);
  const totals = totalsBySource(inPeriod(income.rows, period, income.today));
  const all = sources.reduce((t, s) => t + totals[s], 0);
  const positive = sources.reduce((t, s) => t + Math.max(0, totals[s]), 0);

  return (
    <section
      aria-labelledby="income-by-source"
      className="mb-7 rounded-2xl border border-[var(--line)] bg-[var(--popover)] p-5 shadow-[var(--shadow-s)]"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="income-by-source" className="text-base font-bold text-[var(--brand-text)]">
            Income by source
          </h2>
          <p className="text-xs text-[var(--brand-text-muted)]">Paid money, less refunds, by the day it was paid.</p>
        </div>
        <PeriodChips value={period} onChange={setPeriod} />
      </div>

      <div className={cn("grid gap-3", GRID[sources.length + 1])}>
        {sources.map((s) => (
          <div key={s} className="rounded-xl border border-[var(--line)] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: INCOME_SOURCES[s].color }} aria-hidden />
              {INCOME_SOURCES[s].label}
            </div>
            <div className="mt-1 text-lg font-extrabold tabular-nums text-[var(--brand-text)]">{formatPeso(totals[s])}</div>
          </div>
        ))}
        <div className="rounded-xl bg-[var(--brand-bg)] px-4 py-3">
          <div className="text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">All income</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-[var(--brand-text)]">{formatPeso(all)}</div>
        </div>
      </div>

      {sources.length > 1 && positive > 0 && (
        <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-[var(--bg-2)]" aria-hidden>
          {sources.map((s) =>
            totals[s] > 0 ? (
              <span key={s} style={{ width: `${(totals[s] / positive) * 100}%`, background: INCOME_SOURCES[s].color }} />
            ) : null
          )}
        </div>
      )}
    </section>
  );
}
