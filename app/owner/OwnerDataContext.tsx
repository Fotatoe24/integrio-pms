"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { requireRole, logout, IntegrioUser } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { readCache, writeCache } from "@/lib/cache";
import { useTheme } from "@/contexts/ThemeContext";
import type { Employee, ExpenseNote, Payment, Receiver, Booking, Property, RedFlag } from "./types";

interface OwnerDataContextValue {
  user: IntegrioUser | null;
  loading: boolean;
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
  removeReceiver: (id: string) => Promise<void>;

  inviteEmployee: (input: {
    name: string;
    email: string;
    role: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  resendInvite: (emp: Employee) => Promise<{ ok: boolean; error?: string }>;
  revokeEmployee: (emp: Employee) => Promise<void>;
  reactivateEmployee: (emp: Employee) => Promise<void>;
  removeEmployee: (emp: Employee) => Promise<void>;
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

const OwnerDataContext = createContext<OwnerDataContextValue | null>(null);

export function useOwnerData() {
  const ctx = useContext(OwnerDataContext);
  if (!ctx) throw new Error("useOwnerData must be used within <OwnerDataProvider>");
  return ctx;
}

export function OwnerDataProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<IntegrioUser | null>(null);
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

  const applySnapshot = useCallback((snap: OwnerSnapshot) => {
    setProperties(snap.properties);
    setBookings(snap.bookings);
    setPayments(snap.payments);
    setEmployees(snap.employees);
    setExpenseNotes(snap.expenseNotes);
    setReceivers(snap.receivers);
  }, []);

  const loadAll = useCallback(async (u: IntegrioUser) => {
    const ownerId = u.id;

    // Paint the last copy at once; only show the skeleton on a cold load.
    const cached = readCache<OwnerSnapshot>(OWNER_CACHE_KEY);
    if (cached) {
      applySnapshot(cached);
      setLoading(false);
    }

    // Staff, expenses and receivers don't depend on properties: load them
    // alongside the property -> booking -> payment chain.
    const chain = (async () => {
      const { data: props } = await supabase.from("Property").select("id, name").eq("owner_id", ownerId);
      const propertyIds = (props ?? []).map((p) => p.id);
      const { data: book } =
        propertyIds.length > 0
          ? await supabase
              .from("Booking")
              .select("*, Property(name), Payment(id, type, amount, status, paidAt)")
              .in("propertyId", propertyIds)
              .order("checkIn", { ascending: false })
          : { data: [] };
      const bookingIds = (book ?? []).map((bk) => bk.id);
      const { data: pay } =
        bookingIds.length > 0
          ? await supabase
              .from("Payment")
              .select("*, Booking(guestName, Property(name))")
              .in("bookingId", bookingIds)
              .order("createdAt", { ascending: false })
          : { data: [] };
      return { props, book, pay };
    })();

    const [{ props, book, pay }, { data: emp }, { data: exp }, { data: rec }] = await Promise.all([
      chain,
      supabase
        .from("User")
        .select("id, name, email, role, status, createdAt, invited_at")
        .eq("owner_id", ownerId)
        .order("createdAt", { ascending: false }),
      supabase.from("ExpenseNote").select("*").eq("owner_id", ownerId).order("createdAt", { ascending: false }),
      supabase.from("Receiver").select("*").eq("owner_id", ownerId).order("createdAt", { ascending: true }),
    ]);

    const snap: OwnerSnapshot = {
      properties: props ?? cached?.properties ?? [],
      bookings: book ?? cached?.bookings ?? [],
      payments: pay ?? cached?.payments ?? [],
      employees: emp ?? cached?.employees ?? [],
      expenseNotes: exp ?? cached?.expenseNotes ?? [],
      receivers: rec ?? cached?.receivers ?? [],
    };
    applySnapshot(snap);
    writeCache(OWNER_CACHE_KEY, snap);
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
    const u = requireRole(["OWNER_ADMIN", "CO_OWNER", "ADMIN"], router);
    if (u) {
      setUser(u);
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
    const { data, error } = await supabase
      .from("Receiver")
      .insert({ owner_id: user.id, name: name.trim() })
      .select()
      .single();
    if (!error && data) {
      setReceivers((prev) => [...prev, data]);
      return true;
    }
    return false;
  }

  async function removeReceiver(id: string) {
    const { error } = await supabase.from("Receiver").delete().eq("id", id);
    if (!error) setReceivers((prev) => prev.filter((r) => r.id !== id));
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
    const { error } = await supabase.from("User").update({ status: "revoked" }).eq("id", emp.id);
    if (!error) setEmployees((prev) => prev.map((e) => (e.id === emp.id ? { ...e, status: "revoked" } : e)));
  }

  async function reactivateEmployee(emp: Employee) {
    const { error } = await supabase.from("User").update({ status: "active" }).eq("id", emp.id);
    if (!error) setEmployees((prev) => prev.map((e) => (e.id === emp.id ? { ...e, status: "active" } : e)));
  }

  async function removeEmployee(emp: Employee) {
    const { error } = await supabase.from("User").delete().eq("id", emp.id);
    if (!error) setEmployees((prev) => prev.filter((e) => e.id !== emp.id));
  }

  const value: OwnerDataContextValue = {
    user,
    loading,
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
