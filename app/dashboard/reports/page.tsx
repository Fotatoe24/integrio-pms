"use client";

import { useEffect, useState } from "react";
import { LoadError } from "@/components/addon-ui";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import type { DashboardResult } from "@/lib/dashboard-queries";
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

export default function ReportsPage() {
  const [monthlyData, setMonthlyData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  // Revenue split by source, when the account has an add-on on.
  const [bySource, setBySource] = useState<{ sources: IncomeSource[]; months: ReturnType<typeof monthlyBySource> } | null>(null);

  useEffect(() => {
    loadReports();
  }, []);

  const [loadFailed, setLoadFailed] = useState(false);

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

    // Build monthly data for last 6 months
    const months: Record<
      string,
      { month: string; bookings: number; guests: number; revenue: number }
    > = {};
    const now = new Date();

    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
        2,
        "0"
      )}`;
      months[key] = {
        month: d.toLocaleDateString("en-PH", {
          month: "short",
          year: "2-digit",
        }),
        bookings: 0,
        guests: 0,
        revenue: 0,
      };
    }

    bookings?.forEach((b) => {
      const key = b.checkIn.substring(0, 7);
      if (months[key]) {
        months[key].bookings++;
        months[key].guests += b.guestCount;
      }
    });

    payments?.forEach((p) => {
      if (!p.paidAt) return;
      const key = p.paidAt.substring(0, 7);
      if (months[key] && p.type !== "REFUND") {
        months[key].revenue += Number(p.amount);
      }
    });

    setMonthlyData(Object.values(months));
    const income = data?.income;
    const sources = income ? shownSources(income) : [];
    setBySource(income && sources.length > 1 ? { sources, months: monthlyBySource(income.rows, 6, income.today) } : null);
    setLoading(false);
  }

  return (
    <div>
      {loadFailed && <LoadError what="reports" stale={!!dashboardCached("reports")} onRetry={loadReports} />}
      <div style={{ marginBottom: 24 }}>
        <h1
          style={{
            fontSize: 24,
            fontWeight: 700,
            color: "var(--brand-text)",
            marginBottom: 4,
          }}
        >
          Reports
        </h1>
        <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>
          6-month overview of bookings, guests and revenue
        </p>
      </div>

      {loading ? (
        <SkeletonChart count={2} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          {/* Bookings chart */}
          <div
            style={{
              background: "var(--brand-surface)",
              borderRadius: 16,
              padding: 28,
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            }}
          >
            <h2
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: "var(--brand-text)",
                marginBottom: 20,
              }}
            >
              📅 Monthly Bookings
            </h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--bg-2)" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }}
                />
                <YAxis tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }} />
                <Tooltip />
                <Bar
                  dataKey="bookings"
                  fill="var(--brand-text)"
                  radius={[6, 6, 0, 0]}
                  name="Bookings"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Guests chart */}
          <div
            style={{
              background: "var(--brand-surface)",
              borderRadius: 16,
              padding: 28,
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            }}
          >
            <h2
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: "var(--brand-text)",
                marginBottom: 20,
              }}
            >
              👥 Monthly Guests
            </h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--bg-2)" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }}
                />
                <YAxis tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }} />
                <Tooltip />
                <Bar
                  dataKey="guests"
                  fill="var(--brand-accent)"
                  radius={[6, 6, 0, 0]}
                  name="Guests"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Revenue chart */}
          <div
            style={{
              background: "var(--brand-surface)",
              borderRadius: 16,
              padding: 28,
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            }}
          >
            <h2
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: "var(--brand-text)",
                marginBottom: 20,
              }}
            >
              💰 Monthly Revenue (₱)
            </h2>
            {bySource ? (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={bySource.months}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--bg-2)" />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }} />
                  <YAxis tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }} />
                  <Tooltip
                    formatter={(val: unknown) => `₱${Number(val).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`}
                  />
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
                <CartesianGrid strokeDasharray="3 3" stroke="var(--bg-2)" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }}
                />
                <YAxis tick={{ fontSize: 12, fill: "var(--brand-text-muted)" }} />
                <Tooltip
                  formatter={(val: unknown) =>
                    `₱${(val as number).toLocaleString()}`
                  }
                />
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
          </div>
        </div>
      )}
    </div>
  );
}
