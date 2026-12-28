// Browser-side session helpers. These read the user object that /login
// caches in localStorage. They do NOT verify the JWT: that happens
// server-side in proxy.ts and the API routes.
import { useMemo, useSyncExternalStore } from "react";
import { homeRouteFor, normalizeRole } from "@/lib/roles";
import { clearCache } from "@/lib/cache";

const STORAGE_KEY = "integrio_user";

export interface IntegrioUser {
  id: string;
  email: string;
  username?: string | null;
  name: string;
  // Raw value from the User table: may be a legacy lowercase role
  // ("owner", "booker", ...). Compare through normalizeRole().
  role: string;
  owner_id: string | null;
  avatarColor?: string;
  avatarUrl?: string | null;
  mustChangePassword?: boolean;
}

export function getCurrentUser(): IntegrioUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/**
 * React hook for the cached user. Returns null during server rendering and
 * until hydration, then the stored user (or null when signed out).
 */
export function useCurrentUser(): IntegrioUser | null {
  const raw = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(STORAGE_KEY),
    () => null
  );
  return useMemo(() => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as IntegrioUser;
    } catch {
      return null;
    }
  }, [raw]);
}

export function setCurrentUser(user: IntegrioUser) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
  // "storage" only fires in other tabs; tell this tab's hooks too.
  window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }));
}

/** The user when their role is one of allowedRoles, else null. No redirect. */
export function allowedUser(user: IntegrioUser | null, allowedRoles: string[]): IntegrioUser | null {
  if (!user) return null;
  const role = normalizeRole(user.role);
  return role && allowedRoles.map(normalizeRole).includes(role) ? user : null;
}

/**
 * Returns the cached user if their role is allowed, otherwise redirects
 * (to /login, or to the user's own home page) and returns null.
 */
export function requireRole(
  allowedRoles: string[],
  router: { push: (path: string) => void }
): IntegrioUser | null {
  const user = getCurrentUser();

  if (!user) {
    router.push("/login");
    return null;
  }

  const role = normalizeRole(user.role);
  const allowed = allowedRoles.map(normalizeRole);
  if (!role || !allowed.includes(role)) {
    router.push(homeRouteFor(user.role));
    return null;
  }

  return user;
}

/**
 * Signs out everywhere: clears the httpOnly auth cookie on the server
 * (JavaScript cannot delete it directly) and the cached user, then
 * returns to the login page.
 */
export async function logout() {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch {
    // Still clear local state and leave; the cookie expires on its own.
  }
  localStorage.removeItem(STORAGE_KEY);
  clearCache();
  window.location.href = "/login";
}
