"use client";
// A small per-tab cache for data the browser has already loaded, so pages
// can show the last copy instantly and refresh it in the background
// ("stale-while-revalidate"). Entries are kept in memory and in
// sessionStorage, keyed by the signed-in user, and cleared on logout.
import { getCurrentUser } from "@/lib/session";

const PREFIX = "integrio:cache:";
const memory = new Map<string, unknown>();

function fullKey(key: string) {
  const user = getCurrentUser();
  return user ? `${PREFIX}${user.id}:${key}` : null;
}

export function readCache<T>(key: string): T | undefined {
  const k = fullKey(key);
  if (!k) return undefined;
  if (memory.has(k)) return memory.get(k) as T;
  try {
    const raw = sessionStorage.getItem(k);
    if (raw == null) return undefined;
    const value = JSON.parse(raw) as T;
    memory.set(k, value);
    return value;
  } catch {
    return undefined;
  }
}

export function writeCache(key: string, value: unknown) {
  const k = fullKey(key);
  if (!k) return;
  memory.set(k, value);
  try {
    sessionStorage.setItem(k, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: the in-memory copy still works.
  }
}

/** Forget everything cached in this tab (used on logout). */
export function clearCache() {
  memory.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(PREFIX)) sessionStorage.removeItem(k);
    }
  } catch {
    // Nothing to clear.
  }
}
