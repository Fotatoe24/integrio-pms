"use client";
// Browser-side access to dashboard data. Reads go through
// /api/dashboard/<query>, which scopes them to the signed-in account on the
// server (see lib/dashboard-queries.ts). Results are cached per tab so a
// page can paint the last copy at once while a fresh one loads.
import type { DashboardQuery, DashboardResult } from "@/lib/dashboard-queries";
import { readCache, writeCache } from "@/lib/cache";

const inFlight = new Map<string, Promise<unknown>>();

/** The last loaded copy of a query in this tab, if any. */
export function dashboardCached<Q extends DashboardQuery>(query: Q): DashboardResult<Q> | undefined {
  return readCache<DashboardResult<Q>>(`dashboard:${query}`);
}

/** Loads one dashboard query fresh. Returns null (and logs) if it fails. */
export async function dashboardGet<Q extends DashboardQuery>(
  query: Q
): Promise<DashboardResult<Q> | null> {
  // Pages that mount together share one request instead of racing.
  const pending = inFlight.get(query);
  if (pending) return pending as Promise<DashboardResult<Q> | null>;

  const request = (async () => {
    try {
      const res = await fetch(`/api/dashboard/${query}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      writeCache(`dashboard:${query}`, json);
      return json as DashboardResult<Q>;
    } catch (err) {
      console.error(`Could not load dashboard data "${query}":`, err);
      return null;
    } finally {
      inFlight.delete(query);
    }
  })();
  inFlight.set(query, request);
  return request;
}
