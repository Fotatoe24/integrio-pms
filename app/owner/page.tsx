"use client";

import React, { useMemo, useState } from "react";
import { useOwnerData } from "./OwnerDataContext";
import { formatCurrency } from "./ownerStyles";
import {
  OverviewMode,
  getWeekRange,
  getMonthRange,
  getYearRange,
  formatRangeLabel,
  inRange,
  computeStats,
  computeOccupancy,
  buildChartBuckets,
  buildStayMix,
} from "./overviewHelpers";

export default function OwnerOverviewPage() {
  const { bookings, payments, expenseNotes, employees, properties } = useOwnerData();

  const [overviewMode, setOverviewMode] = useState<OverviewMode>("week");
  const [periodOffset, setPeriodOffset] = useState(0);

  const periodRange = useMemo<[Date, Date]>(() => {
    const now = new Date();
    if (overviewMode === "week") return getWeekRange(now, periodOffset);
    if (overviewMode === "year") return getYearRange(now, periodOffset);
    return getMonthRange(now, periodOffset);
  }, [overviewMode, periodOffset]);

  const periodLabel = useMemo(() => formatRangeLabel(periodRange, overviewMode), [periodRange, overviewMode]);

  const periodBookings = useMemo(() => bookings.filter((b) => inRange(b.checkIn, periodRange)), [bookings, periodRange]);
  const periodPayments = useMemo(() => payments.filter((p) => inRange(p.paidAt, periodRange)), [payments, periodRange]);
  const periodExpenses = useMemo(
    () => expenseNotes.filter((n) => inRange(n.createdAt, periodRange)),
    [expenseNotes, periodRange]
  );

  const periodStats = useMemo(
    () => computeStats(periodBookings, periodPayments, periodExpenses),
    [periodBookings, periodPayments, periodExpenses]
  );

  const periodOccupancy = useMemo(
    () => computeOccupancy(periodBookings, properties.length, periodRange),
    [periodBookings, properties, periodRange]
  );

  const chartBuckets = useMemo(
    () => buildChartBuckets(periodPayments, periodRange, overviewMode),
    [periodPayments, periodRange, overviewMode]
  );
  const chartMax = useMemo(() => Math.max(1, ...chartBuckets.map((b) => b.value)), [chartBuckets]);

  const stayMix = useMemo(() => buildStayMix(periodBookings), [periodBookings]);
  const stayMixTotal = stayMix.reduce((s, e) => s + e.count, 0);

  const activeTeamSize = employees.filter((e) => e.status !== "revoked").length;

  function shiftPeriod(delta: number) {
    setPeriodOffset((o) => o + delta);
  }

  return (
    <>
      {/* Period navigator */}
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 20, gap: 10, flexWrap: "wrap" }}>
        <div className="pnav-owner">
          <button onClick={() => shiftPeriod(-1)} aria-label="Previous period" className="nav-arrow-owner">
            ‹
          </button>
          <span className="pnav-label-owner">{periodLabel}</span>
          <button onClick={() => shiftPeriod(1)} aria-label="Next period" className="nav-arrow-owner">
            ›
          </button>
        </div>
        <div className="seg-owner">
          {(["week", "month", "year"] as OverviewMode[]).map((m) => (
            <button
              key={m}
              onClick={() => {
                setOverviewMode(m);
                setPeriodOffset(0);
              }}
              className={overviewMode === m ? "active" : ""}
            >
              {m === "week" ? "Weekly" : m === "month" ? "Monthly" : "Yearly"}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 20, marginBottom: 28 }}>
        {/* Earnings hero + chart */}
        <div className="earn-owner">
          <div className="cap-owner">
            Net income ·{" "}
            <span>{overviewMode === "week" ? "this week" : overviewMode === "month" ? "this month" : "this year"}</span>
          </div>
          <div className="big-owner">{formatCurrency(periodStats.netIncome)}</div>
          <div style={{ fontSize: 13, color: "var(--brand-text-muted)" }}>Income minus expenses for {periodLabel}</div>

          <div className="chart-owner">
            {chartBuckets.map((b, i) => (
              <div className="bcol-owner" key={i}>
                <div className="bwrap-owner">
                  <div
                    className="bar-owner"
                    style={{ height: `${Math.max(4, Math.round((b.value / chartMax) * 100))}%` }}
                    title={formatCurrency(b.value)}
                  />
                </div>
                <span className="bx-owner">{b.label}</span>
              </div>
            ))}
          </div>

          <div className="earn-sub-owner">
            <span>
              Collected <b>₱{periodStats.collectedRevenue.toLocaleString("en-PH")}</b>
            </span>
            <span>
              Expected <b>₱{periodStats.expectedRevenue.toLocaleString("en-PH")}</b>
            </span>
            <span>
              Expenses <b>₱{periodStats.totalExpenses.toLocaleString("en-PH")}</b>
            </span>
          </div>
        </div>

        {/* Quick stats */}
        <div className="stats-owner">
          {[
            { icon: "👥", value: String(activeTeamSize), label: "Team size" },
            {
              icon: "📅",
              value: String(periodStats.bookingsCount),
              label: `Bookings this ${overviewMode === "week" ? "week" : overviewMode === "month" ? "month" : "year"}`,
            },
            { icon: "🛏️", value: `${periodOccupancy}%`, label: "Occupancy rate" },
          ].map((s) => (
            <div key={s.label} className="stat-owner">
              <div className="lbl-owner">
                {s.icon} {s.label}
              </div>
              <div className="num-owner">{s.value}</div>
            </div>
          ))}
        </div>

        {/* Stay mix */}
        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: "var(--brand-text)" }}>Stay mix</div>
            <span style={{ fontSize: 12.5, color: "var(--brand-text-muted)", fontWeight: 600 }}>
              {stayMixTotal} booking{stayMixTotal === 1 ? "" : "s"}
            </span>
          </div>
          <div className="staymix-owner">
            {stayMix.map((entry) => (
              <div className="smcard-owner" key={entry.key}>
                <div className="sm-top-owner">
                  <span className="sm-count-owner">{entry.count}</span>
                  <span className="sm-pct-owner" style={{ color: entry.colorVar }}>
                    {entry.pct}%
                  </span>
                </div>
                <div className="sm-label-owner">
                  {entry.label} <span className="hrs-owner">{entry.hrs}</span>
                </div>
                <div className="sm-note-owner">{entry.note}</div>
                <div className="sm-bar-owner">
                  <i style={{ width: `${entry.pct}%`, background: entry.colorVar }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

    </>
  );
}
