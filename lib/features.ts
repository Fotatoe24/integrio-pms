"use client";
// Client hook for account-level feature switches.
import { useCallback, useEffect, useState } from "react";

export interface AccountSettings {
  icalEnabled: boolean;
  canEdit: boolean;
}

/**
 * Loads the signed-in user's account settings. `settings` is null while
 * loading; callers should treat iCal as enabled until told otherwise so
 * nothing flickers away for accounts that use it.
 */
export function useAccountSettings() {
  const [settings, setSettings] = useState<AccountSettings | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/account/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setSettings(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const setIcalEnabled = useCallback(async (icalEnabled: boolean) => {
    const res = await fetch("/api/account/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ icalEnabled }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Could not save setting");
    setSettings((s) => (s ? { ...s, icalEnabled } : s));
  }, []);

  return {
    settings,
    icalEnabled: settings?.icalEnabled ?? true,
    setIcalEnabled,
  };
}
