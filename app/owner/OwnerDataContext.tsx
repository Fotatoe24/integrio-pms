"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { allowedUser, requireRole, logout, useCurrentUser, IntegrioUser } from "@/lib/session";
import { readCache, writeCache } from "@/lib/cache";
import { useTheme } from "@/contexts/ThemeContext";
import type { Employee, ExpenseNote, Payment, Receiver, Booking, Property, RedFlag } from "./types";

const OWNER_ROLES = ["OWNER_ADMIN", "CO_OWNER", "ADMIN"];

interface OwnerDataContextValue {
  user: IntegrioUser | null;
  loading: boolean;
  /** Set when the last load failed; the page offers Retry. */
  loadError: string;
  theme: "light" | "dark";
  toggleTheme: () => void;
  logout: () => void;

  employees: Employee[];
  expenseNotes: ExpenseNote[];
  payments: Payment[];
  bookings: Booking[];
  properties: Property[];
  receivers: Receiver[];

  flags: RedFlag[];
  flagsLoading: boolean;
  reloadFlags: () => Promise<void>;

  reloadAll: () => Promise<void>;

  addReceiver: (name: string) => Promise<boolean>;
  removeReceiver: (id: string) => Promise<SendResult>;

  inviteEmployee: (input: {
    name: string;
    email: string;
    role: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  resendInvite: (emp: Employee) => Promise<{ ok: boolean; error?: string }>;
  revokeEmployee: (emp: Employee) => Promise<SendResult>;
  reactivateEmployee: (emp: Employee) => Promise<SendResult>;
  removeEmployee: (emp: Employee) => Promise<SendResult>;
}

interface OwnerSnapshot {
  properties: Property[];
  bookings: Booking[];
  payments: Payment[];
  employees: Employee[];
  expenseNotes: ExpenseNote[];
  receivers: Receiver[];
}
const OWNER_CACHE_KEY = "owner:snapshot";

export interface SendResult<T = unknown> {
  ok: boolean;
  error?: string;
  data?: T;
}

/** JSON request to an owner API route; never throws. */
async function send<T = unknown>(url: string, method: string, body?: unknown): Promise<SendResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data: json as T } : { ok: false, error: json.error || "Something went wrong." };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Check your connection." };
  }
}

const OwnerDataContext = createContext<OwnerDataContextValue | null>(null);

export function useOwnerData() {
  const ctx = useContext(OwnerDataContext);
  if (!ctx) throw new Error("useOwnerData must be used within <OwnerDataProvider>");
  return ctx;
}

export function OwnerDataProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  // The signed-in owner; null (and a redirect) for anyone else.
  const user = allowedUser(useCurrentUser(), OWNER_ROLES);
  const [loading, setLoading] = useState(true);
  const { resolvedTheme: theme, setTheme } = useTheme();

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [expenseNotes, setExpenseNotes] = useState<ExpenseNote[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [receivers, setReceivers] = useState<Receiver[]>([]);

  const [flags, setFlags] = useState<RedFlag[]>([]);
  const [flagsLoading, setFlagsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const applySnapshot = useCallback((snap: OwnerSnapshot) => {
    setProperties(snap.properties);
    setBookings(snap.bookings);
    setPayments(snap.payments);
    setEmployees(snap.employees);
    setExpenseNotes(snap.expenseNotes);
    setReceivers(snap.receivers);
  }, []);

  const loadAll = useCallback(async (_u: IntegrioUser) => {
    // Paint the last copy at once; only show the skeleton on a cold load.
    const cached = readCache<OwnerSnapshot>(OWNER_CACHE_KEY);
    if (cached) {
      applySnapshot(cached);
      setLoading(false);
    }
    // One server call, scoped to the signed-in account.
    try {
      const res = await fetch("/api/owner/data", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not load your dashboard");
      const snap: OwnerSnapshot = {
        properties: json.properties ?? [],
        bookings: json.bookings ?? [],
        payments: json.payments ?? [],
        employees: json.employees ?? [],
        expenseNotes: json.expenseNotes ?? [],
        receivers: json.receivers ?? [],
      };
      applySnapshot(snap);
      writeCache(OWNER_CACHE_KEY, snap);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load your dashboard");
    }
    setLoading(false);
  }, [applySnapshot]);

  const loadFlags = useCallback(async (u: IntegrioUser) => {
    setFlagsLoading(true);
    try {
      const res = await fetch(`/api/owner/redflags?owner_id=${u.id}`);
      const json = await res.json();
      setFlags(json.flags || []);
    } catch {
      setFlags([]);
    }
    setFlagsLoading(false);
  }, []);

  useEffect(() => {
    document.title = "Owner — Integrio";
    const u = requireRole(OWNER_ROLES, router);
    if (u) {
      // Paints the cached dashboard at once on purpose, then refreshes it.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadAll(u);
      loadFlags(u);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleTheme() {
    setTheme(theme === "dark" ? "light" : "dark");
  }

  async function addReceiver(name: string) {
    if (!name.trim() || !user) return false;
    const r = await send<{ receiver: Receiver }>("/api/owner/receivers", "POST", { name: name.trim() });
    if (r.ok && r.data?.receiver) {
      setReceivers((prev) => [...prev, r.data!.receiver]);
      return true;
    }
    return false;
  }

  async function removeReceiver(id: string) {
    const r = await send(`/api/owner/receivers?id=${encodeURIComponent(id)}`, "DELETE");
    if (r.ok) setReceivers((prev) => prev.filter((x) => x.id !== id));
    return r;
  }

  async function inviteEmployee(input: { name: string; email: string; role: string }) {
    if (!user) return { ok: false, error: "Not signed in." };
    try {
      const res = await fetch("/api/invite-employee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The account and owner name come from the session on the server.
        body: JSON.stringify({
          name: input.name.trim(),
          email: input.email.trim().toLowerCase(),
          role: input.role,
        }),
      });
      const json = await res.json().catch(() => ({}));
      // 502: the person was added but the email failed; show them in the list.
      if (res.ok || json.canResend) await loadAll(user);
      if (!res.ok) return { ok: false, error: json.error || "Failed to send invite." };
      return { ok: true };
    } catch {
      return { ok: false, error: "Something went wrong. Please try again." };
    }
  }

  async function resendInvite(emp: Employee) {
    try {
      const res = await fetch("/api/invite-employee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resendId: emp.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: json.error || "Couldn't resend the invite." };
      return { ok: true };
    } catch {
      return { ok: false, error: "Something went wrong. Please try again." };
    }
  }

  async function revokeEmployee(emp: Employee) {
    const r = await send("/api/owner/employees", "PATCH", { id: emp.id, action: "revoke" });
    if (r.ok) setEmployees((prev) => prev.map((e) => (e.id === emp.id ? { ...e, status: "revoked" } : e)));
    return r;
  }

  async function reactivateEmployee(emp: Employee) {
    const r = await send("/api/owner/employees", "PATCH", { id: emp.id, action: "reactivate" });
    if (r.ok) setEmployees((prev) => prev.map((e) => (e.id === emp.id ? { ...e, status: "active" } : e)));
    return r;
  }

  async function removeEmployee(emp: Employee) {
    const r = await send(`/api/owner/employees?id=${encodeURIComponent(emp.id)}`, "DELETE");
    if (r.ok) setEmployees((prev) => prev.filter((e) => e.id !== emp.id));
    return r;
  }

  const value: OwnerDataContextValue = {
    user,
    loading,
    loadError,
    theme,
    toggleTheme,
    logout,
    employees,
    expenseNotes,
    payments,
    bookings,
    properties,
    receivers,
    flags,
    flagsLoading,
    reloadFlags: async () => {
      if (user) await loadFlags(user);
    },
    reloadAll: async () => {
      if (user) await loadAll(user);
    },
    addReceiver,
    removeReceiver,
    inviteEmployee,
    resendInvite,
    revokeEmployee,
    reactivateEmployee,
    removeEmployee,
  };

  return <OwnerDataContext.Provider value={value}>{children}</OwnerDataContext.Provider>;
}
