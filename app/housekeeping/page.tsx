"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { allowedUser, requireRole, useCurrentUser, IntegrioUser } from "@/lib/session";
import { expenseNotes } from "@/lib/expense-notes-client";
import { useToast } from "@/components/feedback";
import { readCache, writeCache } from "@/lib/cache";
import { Skeleton, SkeletonList } from "@/components/ui/Skeleton";
import { useAccountSettings } from "@/lib/features";
import UnitInventoryPanel from "@/components/UnitInventoryPanel";

const HOUSEKEEPING = ["housekeeping"];

type Tab = "Schedule" | "Checklist" | "Expenses";
type ScheduleRange = "soon" | "week";

interface ExpenseNote {
  id: string;
  content: string;
  category: string;
  amount: number;
  createdAt: string;
  updatedAt: string;
  created_by: string;
}

interface Property {
  id: string;
  name: string;
}

interface CheckoutItem {
  id: string;
  propertyId: string;
  guestName: string;
  checkOut: string;
  date: string;
  isToday: boolean;
  isTomorrow: boolean;
  Property?: { name: string };
}

interface CheckinItem {
  id: string;
  propertyId: string;
  guestName: string;
  contactNo: string | null;
  checkIn: string;
  date: string;
  isToday: boolean;
  isTomorrow: boolean;
  totalFee: number | null;
  balance: number;
  paymentStatus: "PAID" | "PARTIAL" | "UNPAID";
  unitReady: boolean;
  unitNotReadyFlag: boolean;
}

interface ChecklistItemRow {
  id: string;
  label: string;
  sort_order: number;
}

interface InstanceItemRow {
  id: string;
  checklistItemId: string;
  is_checked: boolean;
}

const CATEGORIES = [
  "general",
  "cleaning",
  "supplies",
  "maintenance",
  "laundry",
  "other",
];

const CATEGORY_COLORS: Record<string, { bg: string; color: string }> = {
  general: { bg: "var(--bg-2)", color: "var(--muted-ink)" },
  cleaning: { bg: "var(--info-bg)", color: "var(--info-ink)" },
  supplies: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  maintenance: { bg: "var(--bad-bg)", color: "var(--bad-ink)" },
  laundry: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  other: { bg: "var(--note-bg)", color: "var(--note-ink)" },
};

const PAYMENT_COLORS: Record<string, { bg: string; color: string }> = {
  PAID: { bg: "var(--ok-bg)", color: "var(--ok-ink)" },
  PARTIAL: { bg: "var(--warn-bg)", color: "var(--warn-ink)" },
  UNPAID: { bg: "var(--bad-bg)", color: "var(--bad-ink)" },
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
  });
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-PH", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatCurrency(n: number) {
  return `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
}

export default function HousekeepingPage() {
  const router = useRouter();
  // The signed-in housekeeper; null (and a redirect) for anyone else.
  const user = allowedUser(useCurrentUser(), HOUSEKEEPING);
  const [activeTab, setActiveTab] = useState<Tab>("Schedule");
  const [loading, setLoading] = useState(true);

  // Time in/out — read-only badge. time_in is set the moment they log in;
  // time_out is a fixed 5:00 PM Manila marker written at the same time,
  // not a live event. No button, nothing to click here.
  const [timeIn, setTimeIn] = useState<string | null>(null);
  const [timeOut, setTimeOut] = useState<string | null>(null);
  const [isLate, setIsLate] = useState(false);

  // Schedule
  const [scheduleRange, setScheduleRange] = useState<ScheduleRange>("soon");
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [properties, setProperties] = useState<Property[]>([]);
  const [checkouts, setCheckouts] = useState<CheckoutItem[]>([]);
  const [checkins, setCheckins] = useState<CheckinItem[]>([]);

  // Checklist
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("");
  const { isOn } = useAccountSettings();
  const [checklistTitle, setChecklistTitle] = useState<string>("");
  const [checklistItems, setChecklistItems] = useState<ChecklistItemRow[]>([]);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [instanceItems, setInstanceItems] = useState<InstanceItemRow[]>([]);
  // Which unit's checklist has loaded; loading until it matches the one picked.
  const [checklistLoadedFor, setChecklistLoadedFor] = useState<string | null>(null);
  const [noActiveChecklist, setNoActiveChecklist] = useState(false);

  // Expenses
  const [notes, setNotes] = useState<ExpenseNote[]>([]);
  const [expLoading, setExpLoading] = useState(true);
  const [expError, setExpError] = useState("");
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("general");
  const [amount, setAmount] = useState("");

  // First load only: `loading` starts true.
  async function loadEverything(u: IntegrioUser) {

    // Read-only fetch — does NOT create or modify a log. Clock-in already
    // happened at login (see login page). This just powers the badge.
    try {
      const res = await fetch(`/api/housekeeping/login-log?userId=${u.id}`);
      const log = await res.json();
      if (log) {
        setTimeIn(log.time_in);
        setTimeOut(log.time_out);
        setIsLate(log.is_late);
      }
    } catch {
      // non-blocking
    }

    await Promise.all([loadSchedule(u, "soon"), loadExpenses(u)]);
    setLoading(false);
  }

  async function loadSchedule(u: IntegrioUser, range: ScheduleRange) {
    const ownerId = u.owner_id ?? u.id;
    const days = range === "week" ? 7 : 1;
    // Paint the last copy of this range at once, then refresh it.
    const cacheKey = `housekeeping:schedule:${days}`;
    const cached = readCache<{ properties: typeof properties; checkouts: typeof checkouts; checkins: typeof checkins }>(cacheKey);
    if (cached) {
      setProperties(cached.properties);
      setCheckouts(cached.checkouts);
      setCheckins(cached.checkins);
      setScheduleLoading(false);
    } else {
      setScheduleLoading(true);
    }
    try {
      const res = await fetch(
        `/api/housekeeping/schedule?owner_id=${ownerId}&days=${days}`
      );
      const json = await res.json();
      setProperties(json.properties || []);
      setCheckouts(json.checkouts || []);
      setCheckins(json.checkins || []);
      writeCache(cacheKey, {
        properties: json.properties || [],
        checkouts: json.checkouts || [],
        checkins: json.checkins || [],
      });
      if (!selectedPropertyId && json.properties?.length) {
        setSelectedPropertyId(json.properties[0].id);
      }
    } catch {
      if (!cached) {
        setProperties([]);
        setCheckouts([]);
        setCheckins([]);
      }
    }
    setScheduleLoading(false);
  }

  function switchScheduleRange(range: ScheduleRange) {
    setScheduleRange(range);
    if (user) loadSchedule(user, range);
  }

  async function loadChecklist(u: IntegrioUser, propertyId: string) {
    if (!propertyId) return;
    const ownerId = u.owner_id ?? u.id;
    try {
      const res = await fetch(
        `/api/housekeeping/checklist?owner_id=${ownerId}&propertyId=${propertyId}`
      );
      const json = await res.json();
      if (!json.checklist) {
        setNoActiveChecklist(true);
        setChecklistItems([]);
        setInstanceItems([]);
        setInstanceId(null);
      } else {
        setNoActiveChecklist(false);
        setChecklistTitle(json.checklist.title);
        setChecklistItems(json.items || []);
        setInstanceId(json.instance?.id || null);
        setInstanceItems(json.instance?.ChecklistInstanceItem || []);
      }
    } catch {
      setNoActiveChecklist(true);
    }
    setChecklistLoadedFor(propertyId);
  }

  useEffect(() => {
    document.title = "Housekeeping — Integrio";
    const u = requireRole(HOUSEKEEPING, router);
    // Its state is set after the network calls; the rule can't see past the awaits.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (u) loadEverything(u);
  }, []);

  useEffect(() => {
    if (user && selectedPropertyId && activeTab === "Checklist") {
      // Its state is set after the fetch; the rule can't see past the await.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadChecklist(user, selectedPropertyId);
    }
  }, [selectedPropertyId, activeTab]);

  async function toggleChecklistItem(
    checklistItemId: string,
    currentlyChecked: boolean
  ) {
    if (!user || !instanceId) return;
    const instanceItem = instanceItems.find(
      (i) => i.checklistItemId === checklistItemId
    );
    if (!instanceItem) return;

    const nextChecked = !currentlyChecked;
    setInstanceItems((prev) =>
      prev.map((i) =>
        i.checklistItemId === checklistItemId
          ? { ...i, is_checked: nextChecked }
          : i
      )
    );

    try {
      await fetch("/api/housekeeping/checklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instanceItemId: instanceItem.id,
          isChecked: nextChecked,
          userId: user.id,
          instanceId,
        }),
      });
      // Refresh schedule so "unit ready" flags update once all items are checked
      if (nextChecked) loadSchedule(user, scheduleRange);
    } catch {
      setInstanceItems((prev) =>
        prev.map((i) =>
          i.checklistItemId === checklistItemId
            ? { ...i, is_checked: currentlyChecked }
            : i
        )
      );
    }
  }

  // ── Expense notes ─────────────────────────────────────────────────────

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the account comes from the session cookie
  async function loadExpenses(_u: IntegrioUser) {
    setExpLoading(true);
    const r = await expenseNotes.list();
    if (r.ok) {
      setNotes(r.data.notes);
      setExpError("");
    } else setExpError(r.error);
    setExpLoading(false);
  }

  async function handleAddExpense() {
    if (!content.trim() || !user) return;
    setSubmitting(true);
    const r = await expenseNotes.add({ content: content.trim(), category, amount: parseFloat(amount) || 0 });
    if (r.ok) {
      setNotes((prev) => [r.data.note, ...prev]);
      setContent("");
      setCategory("general");
      setAmount("");
      toast("Note saved");
    } else toast(r.error, { tone: "error" });
    setSubmitting(false);
  }

  // Deletes at once, with Undo (puts the note back) for a few seconds.
  async function handleDeleteExpense(id: string) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    setNotes((prev) => prev.filter((n) => n.id !== id));
    const r = await expenseNotes.remove(id);
    if (!r.ok) {
      setNotes((prev) => [note, ...prev]);
      toast(r.error, { tone: "error" });
      return;
    }
    toast("Note deleted", {
      action: {
        label: "Undo",
        run: async () => {
          const back = await expenseNotes.add({ content: note.content, category: note.category, amount: Number(note.amount) || 0 });
          if (back.ok) setNotes((prev) => [back.data.note, ...prev]);
          else toast(back.error, { tone: "error" });
        },
      },
    });
  }

  const propertyName = (propertyId: string) =>
    properties.find((p) => p.id === propertyId)?.name || "Unit";

  const checkoutsGrouped = useMemo(() => {
    const today = checkouts.filter((c) => c.isToday);
    const tomorrow = checkouts.filter((c) => c.isTomorrow);
    const rest = checkouts.filter((c) => !c.isToday && !c.isTomorrow);
    return { today, tomorrow, rest };
  }, [checkouts]);

  const checkinFlags = checkins.filter((c) => c.unitNotReadyFlag);

  const TABS: Tab[] = ["Schedule", "Checklist", "Expenses"];

  const cardStyle: React.CSSProperties = {
    background: "var(--brand-surface)",
    border: "1px solid var(--brand-border)",
    borderRadius: 16,
    boxShadow: "0 2px 12px rgba(0,0,0,0.4)",
  };

  const pillButtonStyle = (active: boolean): React.CSSProperties => ({
    padding: "8px 16px",
    fontSize: 13,
    fontWeight: 600,
    border: "none",
    cursor: "pointer",
    background: active ? "var(--brand-text)" : "var(--brand-surface)",
    color: active ? "var(--background)" : "var(--brand-text-muted)",
  });

  if (!user) return null;

  return (
    <div>
      <div
        style={{ maxWidth: 900 }}
      >
        {/* Title */}
        <div style={{ marginBottom: 24 }}>
          <h1
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: "var(--brand-text)",
              marginBottom: 4,
            }}
          >
            Today&apos;s Work
          </h1>
          <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>
            Schedule, checklist, and expense notes
          </p>
          {/* Time in/out badge — read-only, no button */}
          {timeIn && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
                fontWeight: 600,
                marginTop: 10,
                width: "fit-content",
                background: isLate ? "color-mix(in srgb, var(--amber) 15%, transparent)" : "color-mix(in srgb, var(--green) 15%, transparent)",
                color: isLate ? "var(--amber)" : "var(--green)",
                borderRadius: 20,
                padding: "3px 12px",
              }}
            >
              {isLate ? "⏰ Late in" : "✓ On time"} {formatTime(timeIn)} · Out{" "}
              {formatTime(timeOut)}
            </div>
          )}
        </div>

        {/* Tabs */}
        <div
          style={{
            display: "flex",
            gap: 8,
            marginBottom: 24,
            flexWrap: "wrap",
          }}
        >
          {TABS.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              style={{
                padding: "6px 18px",
                borderRadius: 20,
                fontSize: 13,
                fontWeight: 600,
                border:
                  activeTab === tab
                    ? "none"
                    : "1.5px solid var(--brand-border)",
                background:
                  activeTab === tab
                    ? "var(--brand-text)"
                    : "var(--brand-surface)",
                color:
                  activeTab === tab
                    ? "var(--background)"
                    : "var(--brand-text-muted)",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {tab}
              {tab === "Schedule" && checkinFlags.length > 0 && (
                <span
                  style={{
                    background:
                      activeTab === tab ? "var(--brand-bg)" : "var(--danger)",
                    color: activeTab === tab ? "var(--brand-text)" : "white",
                    borderRadius: 20,
                    fontSize: 10,
                    fontWeight: 700,
                    padding: "1px 6px",
                    minWidth: 16,
                    textAlign: "center",
                  }}
                >
                  {checkinFlags.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {loading ? (
          <SkeletonList rows={4} label="Loading" />
        ) : (
          <>
            {/* ── Schedule ── */}
            {activeTab === "Schedule" && (
              <div
                style={{ display: "flex", flexDirection: "column", gap: 24 }}
              >
                {/* Range toggle */}
                <div
                  style={{
                    display: "flex",
                    border: "1.5px solid var(--brand-border)",
                    borderRadius: 10,
                    overflow: "hidden",
                    width: "fit-content",
                  }}
                >
                  <button
                    style={pillButtonStyle(scheduleRange === "soon")}
                    onClick={() => switchScheduleRange("soon")}
                  >
                    Today &amp; Tomorrow
                  </button>
                  <button
                    style={pillButtonStyle(scheduleRange === "week")}
                    onClick={() => switchScheduleRange("week")}
                  >
                    This Week
                  </button>
                </div>

                {scheduleLoading ? (
                  <SkeletonList rows={4} label="Loading schedule" />
                ) : (
                  <>
                    {/* Guests checking in */}
                    <div style={{ ...cardStyle, padding: "22px 24px" }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "var(--brand-text-muted)",
                          textTransform: "uppercase",
                          letterSpacing: "0.06em",
                          marginBottom: 16,
                        }}
                      >
                        Checking in — Today &amp; Tomorrow
                      </div>
                      {checkins.length === 0 ? (
                        <p
                          style={{
                            fontSize: 13,
                            color: "var(--brand-text-muted)",
                          }}
                        >
                          No check-ins today or tomorrow.
                        </p>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                          }}
                        >
                          {checkins.map((c) => (
                            <div
                              key={c.id}
                              style={{
                                border: `1.5px solid ${
                                  c.unitNotReadyFlag
                                    ? "var(--danger)"
                                    : "var(--brand-border)"
                                }`,
                                borderRadius: 12,
                                padding: "14px 16px",
                                background: c.isToday
                                  ? "rgba(163,230,53,0.06)"
                                  : "transparent",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "flex-start",
                                  flexWrap: "wrap",
                                  gap: 10,
                                }}
                              >
                                <div>
                                  <div
                                    style={{
                                      fontWeight: 700,
                                      fontSize: 14,
                                      color: "var(--brand-text)",
                                      marginBottom: 3,
                                    }}
                                  >
                                    {c.guestName}
                                    <span
                                      style={{
                                        marginLeft: 8,
                                        fontSize: 11,
                                        fontWeight: 600,
                                        padding: "2px 8px",
                                        borderRadius: 20,
                                        background: c.isToday
                                          ? "var(--brand-accent)"
                                          : "var(--brand-border)",
                                        color: c.isToday
                                          ? "#ffffff"
                                          : "var(--brand-text-muted)",
                                      }}
                                    >
                                      {c.isToday ? "Today" : "Tomorrow"}
                                    </span>
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 12,
                                      color: "var(--brand-text-muted)",
                                    }}
                                  >
                                    🏠 {propertyName(c.propertyId)} ·{" "}
                                    {c.contactNo || "No contact"}
                                  </div>
                                </div>
                                <div style={{ textAlign: "right" }}>
                                  <span
                                    style={{
                                      padding: "3px 10px",
                                      borderRadius: 20,
                                      fontSize: 11,
                                      fontWeight: 600,
                                      background:
                                        PAYMENT_COLORS[c.paymentStatus]?.bg,
                                      color:
                                        PAYMENT_COLORS[c.paymentStatus]?.color,
                                    }}
                                  >
                                    {c.paymentStatus}
                                  </span>
                                  {c.balance > 0 && (
                                    <div
                                      style={{
                                        fontSize: 12,
                                        color: "var(--danger)",
                                        fontWeight: 600,
                                        marginTop: 4,
                                      }}
                                    >
                                      {formatCurrency(c.balance)} due
                                    </div>
                                  )}
                                </div>
                              </div>
                              {c.unitNotReadyFlag && (
                                <div
                                  style={{
                                    marginTop: 10,
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: "var(--danger)",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  ⚠️ Unit not cleaned yet — finish the checklist
                                  before this guest arrives
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Checkouts */}
                    <div style={{ ...cardStyle, padding: "22px 24px" }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "var(--brand-text-muted)",
                          textTransform: "uppercase",
                          letterSpacing: "0.06em",
                          marginBottom: 16,
                        }}
                      >
                        Checkouts to clean —{" "}
                        {scheduleRange === "week"
                          ? "This week"
                          : "Today & tomorrow"}
                      </div>

                      {checkouts.length === 0 ? (
                        <p
                          style={{
                            fontSize: 13,
                            color: "var(--brand-text-muted)",
                          }}
                        >
                          No checkouts scheduled.
                        </p>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                          }}
                        >
                          {[
                            ...checkoutsGrouped.today,
                            ...checkoutsGrouped.tomorrow,
                            ...checkoutsGrouped.rest,
                          ].map((c) => (
                            <div
                              key={c.id}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                border: "1.5px solid var(--brand-border)",
                                borderRadius: 12,
                                padding: "12px 16px",
                                background: c.isToday
                                  ? "rgba(163,230,53,0.06)"
                                  : c.isTomorrow
                                  ? "rgba(255,243,205,0.06)"
                                  : "transparent",
                              }}
                            >
                              <div>
                                <div
                                  style={{
                                    fontWeight: 600,
                                    fontSize: 14,
                                    color: "var(--brand-text)",
                                  }}
                                >
                                  {propertyName(c.propertyId)} · {c.guestName}
                                </div>
                                <div
                                  style={{
                                    fontSize: 12,
                                    color: "var(--brand-text-muted)",
                                  }}
                                >
                                  {formatDate(c.checkOut)}
                                </div>
                              </div>
                              {(c.isToday || c.isTomorrow) && (
                                <span
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    padding: "3px 10px",
                                    borderRadius: 20,
                                    background: c.isToday
                                      ? "var(--brand-accent)"
                                      : "var(--warn-bg)",
                                    color: c.isToday ? "#ffffff" : "var(--warn-ink)",
                                  }}
                                >
                                  {c.isToday ? "TODAY" : "TOMORROW"}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ── Checklist ── */}
            {activeTab === "Checklist" && (
              <div
                style={{ display: "flex", flexDirection: "column", gap: 16 }}
              >
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {properties.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => setSelectedPropertyId(p.id)}
                      style={{
                        padding: "8px 16px",
                        borderRadius: 10,
                        fontSize: 13,
                        fontWeight: 600,
                        border:
                          selectedPropertyId === p.id
                            ? "none"
                            : "1.5px solid var(--brand-border)",
                        background:
                          selectedPropertyId === p.id
                            ? "var(--brand-gradient)"
                            : "var(--brand-surface)",
                        color:
                          selectedPropertyId === p.id
                            ? "white"
                            : "var(--brand-text)",
                        cursor: "pointer",
                      }}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>

                <div style={{ ...cardStyle, padding: "22px 24px" }}>
                  {checklistLoadedFor !== selectedPropertyId ? (
                    <div role="status" aria-label="Loading checklist" className="flex flex-col gap-3">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="flex items-center gap-3">
                          <Skeleton className="size-5 rounded-md" />
                          <Skeleton className="h-4 flex-1" />
                        </div>
                      ))}
                    </div>
                  ) : noActiveChecklist ? (
                    <div style={{ textAlign: "center", padding: 30 }}>
                      <div style={{ fontSize: 40, marginBottom: 12 }}>📋</div>
                      <p
                        style={{
                          fontSize: 13,
                          color: "var(--brand-text-muted)",
                        }}
                      >
                        No checklist has been set up by the owner yet.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: "var(--brand-text)",
                          marginBottom: 4,
                        }}
                      >
                        {checklistTitle}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--brand-text-muted)",
                          marginBottom: 18,
                        }}
                      >
                        {propertyName(selectedPropertyId)} · Resets fresh every
                        day
                      </div>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                        }}
                      >
                        {checklistItems
                          .sort((a, b) => a.sort_order - b.sort_order)
                          .map((item) => {
                            const state = instanceItems.find(
                              (i) => i.checklistItemId === item.id
                            );
                            const checked = state?.is_checked || false;
                            return (
                              <label
                                key={item.id}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 12,
                                  padding: "12px 8px",
                                  borderRadius: 10,
                                  cursor: "pointer",
                                  borderBottom: "1px solid var(--background)",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    toggleChecklistItem(item.id, checked)
                                  }
                                  style={{
                                    width: 18,
                                    height: 18,
                                    cursor: "pointer",
                                  }}
                                />
                                <span
                                  style={{
                                    fontSize: 14,
                                    color: checked
                                      ? "var(--brand-text-muted)"
                                      : "var(--brand-text)",
                                    textDecoration: checked
                                      ? "line-through"
                                      : "none",
                                  }}
                                >
                                  {item.label}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                      {checklistItems.length > 0 &&
                        instanceItems.length > 0 &&
                        instanceItems.every((i) => i.is_checked) && (
                          <div
                            style={{
                              marginTop: 16,
                              padding: "10px 14px",
                              background: "var(--ok-bg)",
                              color: "var(--ok-ink)",
                              borderRadius: 10,
                              fontSize: 13,
                              fontWeight: 600,
                            }}
                          >
                            ✓ Unit marked ready — next guest can check in
                          </div>
                        )}
                    </>
                  )}
                </div>

                {selectedPropertyId && isOn("inventory") && (
                  <UnitInventoryPanel key={selectedPropertyId} propertyId={selectedPropertyId} />
                )}
              </div>
            )}

            {/* ── Expenses ── */}
            {activeTab === "Expenses" && (
              <div
                style={{ display: "flex", flexDirection: "column", gap: 24 }}
              >
                {/* Add note card */}
                <div style={{ ...cardStyle, padding: "24px" }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--brand-text-muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      marginBottom: 14,
                    }}
                  >
                    New expense note
                  </div>

                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="Describe the expense — what was purchased, where, quantity..."
                    rows={3}
                    style={{
                      width: "100%",
                      padding: "11px 14px",
                      border: "1.5px solid var(--brand-border)",
                      borderRadius: 10,
                      fontSize: 14,
                      color: "var(--brand-text)",
                      background: "var(--brand-surface)",
                      outline: "none",
                      resize: "vertical",
                      fontFamily: "inherit",
                      marginBottom: 12,
                    }}
                  />

                  <div
                    style={{
                      display: "flex",
                      gap: 10,
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      style={{
                        padding: "9px 12px",
                        border: "1.5px solid var(--brand-border)",
                        borderRadius: 8,
                        fontSize: 13,
                        color: "var(--brand-text)",
                        background: "var(--brand-surface)",
                        outline: "none",
                        cursor: "pointer",
                      }}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c.charAt(0).toUpperCase() + c.slice(1)}
                        </option>
                      ))}
                    </select>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        border: "1.5px solid var(--brand-border)",
                        borderRadius: 8,
                        padding: "0 12px",
                        gap: 4,
                        background: "var(--brand-surface)",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          color: "var(--brand-text-muted)",
                        }}
                      >
                        ₱
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        style={{
                          border: "none",
                          outline: "none",
                          fontSize: 14,
                          color: "var(--brand-text)",
                          background: "transparent",
                          width: 90,
                          padding: "9px 0",
                          fontFamily: "inherit",
                        }}
                      />
                    </div>

                    <button
                      onClick={handleAddExpense}
                      disabled={submitting || !content.trim()}
                      style={{
                        marginLeft: "auto",
                        background:
                          submitting || !content.trim()
                            ? "var(--brand-border)"
                            : "var(--brand-gradient)",
                        color:
                          submitting || !content.trim()
                            ? "var(--brand-text-muted)"
                            : "white",
                        border: "none",
                        borderRadius: 8,
                        padding: "9px 20px",
                        fontSize: 13,
                        fontWeight: 600,
                        cursor:
                          submitting || !content.trim()
                            ? "not-allowed"
                            : "pointer",
                      }}
                    >
                      {submitting ? "Adding..." : "+ Add note"}
                    </button>
                  </div>
                </div>

                {/* Notes feed */}
                {expError && !expLoading && (
                  <div role="alert" style={{ ...cardStyle, padding: "14px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", color: "var(--danger)", fontSize: 14 }}>
                    <span>Couldn&apos;t load notes: {expError}</span>
                    {user && (
                      <button type="button" className="btn-owner" onClick={() => loadExpenses(user)}>
                        Retry
                      </button>
                    )}
                  </div>
                )}
                {expLoading ? (
                  <SkeletonList rows={3} label="Loading notes" />
                ) : notes.length === 0 ? (
                  <div
                    style={{ ...cardStyle, padding: 60, textAlign: "center" }}
                  >
                    <div style={{ fontSize: 48, marginBottom: 16 }}>🧹</div>
                    <h3 style={{ color: "var(--brand-text)", marginBottom: 8 }}>
                      No notes yet
                    </h3>
                    <p
                      style={{ color: "var(--brand-text-muted)", fontSize: 14 }}
                    >
                      Add your first expense note above.
                    </p>
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 12,
                    }}
                  >
                    {notes.map((note) => (
                      <div
                        key={note.id}
                        style={{
                          ...cardStyle,
                          padding: "20px 24px",
                          borderLeft: `4px solid ${
                            CATEGORY_COLORS[note.category]?.bg ||
                            "var(--brand-border)"
                          }`,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            marginBottom: 10,
                          }}
                        >
                          <span
                            style={{
                              padding: "3px 10px",
                              borderRadius: 20,
                              fontSize: 12,
                              fontWeight: 600,
                              background: CATEGORY_COLORS[note.category]?.bg,
                              color: CATEGORY_COLORS[note.category]?.color,
                            }}
                          >
                            {note.category}
                          </span>
                          {note.amount > 0 && (
                            <span
                              style={{
                                marginLeft: "auto",
                                fontSize: 16,
                                fontWeight: 700,
                                color: "var(--brand-text)",
                              }}
                            >
                              {formatCurrency(Number(note.amount))}
                            </span>
                          )}
                        </div>
                        <p
                          style={{
                            fontSize: 14,
                            lineHeight: 1.65,
                            color: "var(--brand-text)",
                            marginBottom: 14,
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {note.content}
                        </p>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                          }}
                        >
                          <span
                            style={{
                              fontSize: 12,
                              color: "var(--brand-text-muted)",
                            }}
                          >
                            {formatDateTime(note.createdAt)}
                          </span>
                          <button
                            onClick={() => handleDeleteExpense(note.id)}
                            style={{
                              padding: "5px 14px",
                              borderRadius: 8,
                              fontSize: 12,
                              fontWeight: 600,
                              border: "1.5px solid var(--bad-line)",
                              background: "var(--bad-bg)",
                              color: "var(--danger)",
                              cursor: "pointer",
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <style>{`
        select option { background: var(--brand-surface); color: var(--brand-text); }
      `}</style>
    </div>
  );
}
