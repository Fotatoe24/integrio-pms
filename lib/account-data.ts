"use client";
// Browser-side access to dashboard data. Reads go through
// /api/dashboard/<query>, which scopes them to the signed-in account on the
// server (see lib/dashboard-queries.ts).
import type { DashboardQuery, DashboardResult } from "@/lib/dashboard-queries";

/** Loads one dashboard query. Returns null (and logs) if it fails. */
export async function dashboardGet<Q extends DashboardQuery>(
  query: Q
): Promise<DashboardResult<Q> | null> {
  try {
    const res = await fetch(`/api/dashboard/${query}`, { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  } catch (err) {
    console.error(`Could not load dashboard data "${query}":`, err);
    return null;
  }
}
