"use client";
// What each receiver collected in a period, from rooms and (when on) the
// restaurant and banquets, so cash counts can be checked against it.
import { useEffect, useState } from "react";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { formatPeso } from "@/components/addon-ui";
import { PeriodChips, shownSources } from "@/components/IncomeBySource";
import { INCOME_SOURCES, inPeriod, totalsByReceiver, type IncomePeriod } from "@/lib/income";
import { SkeletonList } from "@/components/ui/Skeleton";

export function ReceiverCollections({ refreshKey }: { refreshKey?: number }) {
  const [data, setData] = useState(() => dashboardCached("collections") ?? null);
  const [failed, setFailed] = useState(false);
  const [period, setPeriod] = useState<IncomePeriod>("this-month");

  useEffect(() => {
    let live = true;
    dashboardGet("collections").then((fresh) => {
      if (!live) return;
      if (fresh) setData(fresh);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [refreshKey]);

  if (!data) {
    return failed ? (
      <p role="alert" className="text-sm text-[var(--danger)]">
        Couldn&apos;t load collections. Reload to try again.
      </p>
    ) : (
      <SkeletonList rows={3} label="Loading collections" />
    );
  }

  const { income } = data;
  const sources = shownSources(income);
  const rows = totalsByReceiver(
    inPeriod(income.rows, period, income.today),
    data.receivers.map((r) => r.name)
  ).filter((r) => r.receiver !== null || r.total !== 0);
  const total = rows.reduce((t, r) => t + r.total, 0);
  const cols = `minmax(0,1fr) repeat(${sources.length + (sources.length > 1 ? 1 : 0)}, minmax(84px, auto))`;

  return (
    <section
      aria-labelledby="collections-heading"
      className="rounded-[20px] border border-[var(--brand-border)] bg-[var(--brand-surface)] p-6 shadow-[var(--shadow-s)]"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="collections-heading" className="text-[13px] font-extrabold text-[var(--brand-text)]">
            Collections
          </h2>
          <p className="text-xs text-[var(--brand-text-muted)]">
            Paid money each person received, less refunds they gave back.
          </p>
        </div>
        <PeriodChips value={period} onChange={setPeriod} />
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--brand-text-muted)]">Nothing collected in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <div role="table" aria-label="Collections by receiver" className="min-w-[320px] text-sm">
            <div
              role="row"
              className="grid gap-3 border-b border-[var(--line)] pb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--brand-text-muted)]"
              style={{ gridTemplateColumns: cols }}
            >
              <span role="columnheader">Receiver</span>
              {sources.map((s) => (
                <span role="columnheader" key={s} className="text-right">
                  {INCOME_SOURCES[s].label}
                </span>
              ))}
              {sources.length > 1 && (
                <span role="columnheader" className="text-right">
                  Total
                </span>
              )}
            </div>
            {rows.map((r) => (
              <div
                role="row"
                key={r.receiver ?? "—"}
                className="grid items-center gap-3 border-b border-[var(--line)] py-2.5 last:border-0"
                style={{ gridTemplateColumns: cols }}
              >
                <span role="cell" className="truncate font-semibold text-[var(--brand-text)]">
                  {r.receiver ?? <span className="italic text-[var(--brand-text-muted)]">Not recorded</span>}
                </span>
                {sources.map((s) => (
                  <span role="cell" key={s} className="text-right tabular-nums text-[var(--brand-text)]">
                    {r.bySource[s] ? formatPeso(r.bySource[s]) : <span className="text-[var(--brand-text-muted)]">—</span>}
                  </span>
                ))}
                {sources.length > 1 && (
                  <span role="cell" className="text-right font-bold tabular-nums text-[var(--brand-text)]">
                    {formatPeso(r.total)}
                  </span>
                )}
              </div>
            ))}
            <div
              role="row"
              className="grid gap-3 pt-3 font-extrabold text-[var(--brand-text)]"
              style={{ gridTemplateColumns: cols }}
            >
              <span role="cell">All receivers</span>
              {sources.length > 1 &&
                sources.map((s) => (
                  <span role="cell" key={s} className="text-right tabular-nums">
                    {formatPeso(rows.reduce((t, r) => t + r.bySource[s], 0))}
                  </span>
                ))}
              <span role="cell" className="text-right tabular-nums">
                {formatPeso(total)}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
