"use client";

import { useEffect, useState } from "react";
import { Card, LoadError, PageHeader, Stat, formatPeso } from "@/components/addon-ui";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import type { DashboardResult } from "@/lib/dashboard-queries";
import { manilaDate, manilaToday } from "@/lib/booking-rates";
import { SkeletonChart } from "@/components/ui/Skeleton";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  Legend,
} from "recharts";
import { INCOME_SOURCES, monthlyBySource, type IncomeSource } from "@/lib/income";
import { shownSources } from "@/components/IncomeBySource";

interface MonthRow {
  month: string;
  bookings: number;
  guests: number;
  revenue: number;
}

const AXIS_TICK = { fontSize: 12, fill: "var(--brand-text-muted)" };
const TOOLTIP_PROPS = {
  contentStyle: {
    background: "var(--brand-surface)",
    border: "1px solid var(--brand-border)",
    borderRadius: 12,
    color: "var(--brand-text)",
    fontSize: 13,
  },
  labelStyle: { color: "var(--brand-text)", fontWeight: 700 },
  cursor: { fill: "var(--bg-2)" },
};
const pesoTip = (val: unknown) => formatPeso(Number(val));

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-4 sm:p-6">
      <h2 className="mb-4 text-base font-bold">{title}</h2>
      {children}
    </Card>
  );
}

export default function ReportsPage() {
  const [monthlyData, setMonthlyData] = useState<MonthRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // Revenue split by source, when the account has an add-on on.
  const [bySource, setBySource] = useState<{ sources: IncomeSource[]; months: ReturnType<typeof monthlyBySource> } | null>(null);

  useEffect(() => {
    loadReports();
  }, []);

  async function loadReports() {
    // Paint the last copy at once, then refresh it in the background.
    const cached = dashboardCached("reports");
    if (cached) buildReports(cached);
    const fresh = await dashboardGet("reports");
    setLoadFailed(!fresh);
    // Keep the cached charts if the refresh fails.
    if (fresh || !cached) buildReports(fresh);
    else setLoading(false);
  }

  function buildReports(data: DashboardResult<"reports"> | null) {
    const bookings = data?.bookings ?? [];
    const payments = data?.payments ?? [];

    // The last 6 months, counted by the Manila calendar.
    const months: Record<string, MonthRow> = {};
    const [y, m] = manilaToday().split("-").map(Number);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      const key = d.toISOString().slice(0, 7);
      months[key] = {
        month: d.toLocaleDateString("en-PH", { month: "short", year: "2-digit", timeZone: "UTC" }),
        bookings: 0,
        guests: 0,
        revenue: 0,
      };
    }

    for (const b of bookings) {
      const row = months[manilaDate(b.checkIn).slice(0, 7)];
      if (!row) continue;
      row.bookings++;
      row.guests += Number(b.guestCount) || 0;
    }
    for (const p of payments) {
      if (!p.paidAt || p.type === "REFUND") continue;
      const row = months[manilaDate(p.paidAt).slice(0, 7)];
      if (row) row.revenue += Number(p.amount);
    }

    setMonthlyData(Object.values(months));
    const income = data?.income;
    const sources = income ? shownSources(income) : [];
    setBySource(income && sources.length > 1 ? { sources, months: monthlyBySource(income.rows, 6, income.today) } : null);
    setLoading(false);
  }

  const total = (k: "bookings" | "guests" | "revenue") => monthlyData.reduce((t, r) => t + r[k], 0);

  return (
    <div>
      {loadFailed && <LoadError what="reports" stale={!!dashboardCached("reports")} onRetry={loadReports} />}
      <PageHeader title="Reports" subtitle="The last 6 months of bookings, guests and revenue" />

      {loading ? (
        <SkeletonChart count={2} />
      ) : (
        <div className="flex flex-col gap-4 sm:gap-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Bookings" value={total("bookings")} tone="var(--brand-text)" note="By check-in month" />
            <Stat label="Guests" value={total("guests")} note="Head count" />
            <Stat label="Room revenue" value={formatPeso(total("revenue"))} tone="var(--ok-ink)" note="Paid, excluding refunds" />
          </div>

          <ChartCard title="Bookings per month">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--brand-border)" vertical={false} />
                <XAxis dataKey="month" tick={AXIS_TICK} />
                <YAxis tick={AXIS_TICK} allowDecimals={false} width={32} />
                <Tooltip {...TOOLTIP_PROPS} />
                <Bar dataKey="bookings" fill="var(--brand-primary)" radius={[6, 6, 0, 0]} name="Bookings" />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="Guests per month">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--brand-border)" vertical={false} />
                <XAxis dataKey="month" tick={AXIS_TICK} />
                <YAxis tick={AXIS_TICK} allowDecimals={false} width={32} />
                <Tooltip {...TOOLTIP_PROPS} />
                <Bar dataKey="guests" fill="var(--brand-accent)" radius={[6, 6, 0, 0]} name="Guests" />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="Revenue per month (₱)">
            {bySource ? (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={bySource.months}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--brand-border)" vertical={false} />
                  <XAxis dataKey="month" tick={AXIS_TICK} />
                  <YAxis tick={AXIS_TICK} width={56} />
                  <Tooltip {...TOOLTIP_PROPS} formatter={pesoTip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {bySource.sources.map((s, i) => (
                    <Bar
                      key={s}
                      dataKey={s}
                      stackId="revenue"
                      fill={INCOME_SOURCES[s].color}
                      name={INCOME_SOURCES[s].label}
                      radius={i === bySource.sources.length - 1 ? [6, 6, 0, 0] : undefined}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={monthlyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--brand-border)" vertical={false} />
                  <XAxis dataKey="month" tick={AXIS_TICK} />
                  <YAxis tick={AXIS_TICK} width={56} />
                  <Tooltip {...TOOLTIP_PROPS} cursor={{ stroke: "var(--line-2)" }} formatter={pesoTip} />
                  <Line
                    type="monotone"
                    dataKey="revenue"
                    stroke="var(--green)"
                    strokeWidth={3}
                    dot={{ fill: "var(--green)", r: 5 }}
                    name="Revenue"
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </ChartCard>
        </div>
      )}
    </div>
  );
}
