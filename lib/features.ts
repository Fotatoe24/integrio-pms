"use client";
// Client hook for account-level feature switches.
//
// The settings live in one shared store for the whole tab, cached per user,
// so moving between sections (each with its own layout and sidebar) doesn't
// refetch them or briefly show the wrong menu.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { readCache, writeCache } from "@/lib/cache";
import type { AccountFeature } from "@/lib/account-features";

export interface AccountSettings {
  icalEnabled: boolean;
  /** Set by the platform admin; owners only see commissions when on. */
  commissionEnabled?: boolean;
  /** Add-ons, also switched on by the platform admin only. */
  posEnabled?: boolean;
  banquetEnabled?: boolean;
  canEdit: boolean;
}

const CACHE_KEY = "account-settings";
const REFRESH_AFTER_MS = 60_000;

let current: AccountSettings | null = null;
let fetchedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: AccountSettings) {
  current = next;
  writeCache(CACHE_KEY, next);
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function refresh() {
  if (inFlight || Date.now() - fetchedAt < REFRESH_AFTER_MS) return;
  inFlight = fetch("/api/account/settings")
    .then((r) => (r.ok ? r.json() : null))
    .then((data: AccountSettings | null) => {
      if (data) {
        fetchedAt = Date.now();
        set(data);
      }
    })
    .catch(() => {})
    .finally(() => {
      inFlight = null;
    });
}

/**
 * The signed-in user's account settings. `settings` is null until known
 * (first visit only; after that the cached copy is used at once).
 */
export function useAccountSettings() {
  const settings = useSyncExternalStore(
    subscribe,
    () => current,
    () => null
  );

  useEffect(() => {
    if (!current) {
      const cached = readCache<AccountSettings>(CACHE_KEY);
      if (cached) set(cached);
    }
    refresh();
  }, []);

  const setIcalEnabled = useCallback(async (icalEnabled: boolean) => {
    const res = await fetch("/api/account/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ icalEnabled }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Could not save setting");
    if (current) set({ ...current, icalEnabled });
  }, []);

  // Every value is false until the settings are known, so nothing flashes in.
  const flags: Record<AccountFeature, boolean> = {
    ical: settings?.icalEnabled === true,
    commission: settings?.commissionEnabled === true,
    pos: settings?.posEnabled === true,
    banquet: settings?.banquetEnabled === true,
  };

  return {
    settings,
    icalEnabled: flags.ical,
    commissionEnabled: flags.commission,
    posEnabled: flags.pos,
    banquetEnabled: flags.banquet,
    isOn: (feature: AccountFeature) => flags[feature],
    setIcalEnabled,
  };
}
