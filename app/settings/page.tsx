"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getCurrentUser, IntegrioUser } from "@/lib/session";
import { useToast } from "@/components/feedback";
import { isOwnerRole } from "@/lib/roles";
import { useAccountSettings } from "@/lib/features";
import { dashboardGet } from "@/lib/account-data";

interface IcalProperty {
  id: string;
  name: string;
  airbnbIcalUrl: string | null;
  autoSyncEnabled: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: string | null;
}

export default function SettingsPage() {
  const router = useRouter();
  const [user, setUser] = useState<IntegrioUser | null>(null);

  const [icalProperties, setIcalProperties] = useState<IcalProperty[]>([]);
  const [icalLoading, setIcalLoading] = useState(true);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const toast = useToast();
  const { settings: account, icalEnabled, setIcalEnabled } = useAccountSettings();
  const [savingIcal, setSavingIcal] = useState(false);
  const [icalError, setIcalError] = useState("");

  async function handleIcalToggle() {
    setSavingIcal(true);
    setIcalError("");
    try {
      await setIcalEnabled(!icalEnabled);
    } catch (e) {
      setIcalError(e instanceof Error ? e.message : "Could not save setting");
    }
    setSavingIcal(false);
  }

  useEffect(() => {
    document.title = "Settings — Integrio";
    const u = getCurrentUser();
    if (!u) {
      router.push("/login");
      return;
    }
    setUser(u);
  }, []);

  useEffect(() => {
    if (!user) return;
    if (!isOwnerRole(user.role)) {
      setIcalLoading(false);
      return;
    }
    loadIcalProperties();
  }, [user]);

  async function loadIcalProperties() {
    setIcalLoading(true);
    const data = await dashboardGet("sync-settings");
    setIcalProperties(data?.properties ?? []);
    setIcalLoading(false);
  }

  async function toggleAutoSync(propertyId: string, current: boolean) {
    setTogglingId(propertyId);

    // optimistic update
    setIcalProperties((prev) =>
      prev.map((p) =>
        p.id === propertyId ? { ...p, autoSyncEnabled: !current } : p
      )
    );

    const res = await fetch("/api/properties", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: propertyId, autoSyncEnabled: !current }),
    }).catch(() => null);

    if (!res?.ok) {
      const json = await res?.json().catch(() => ({}));
      toast(json?.error || "Couldn't change auto-sync. Try again.", { tone: "error" });
      // revert on failure
      setIcalProperties((prev) =>
        prev.map((p) =>
          p.id === propertyId ? { ...p, autoSyncEnabled: current } : p
        )
      );
    }

    setTogglingId(null);
  }

  if (!user) return null;

  const canManageSync = isOwnerRole(user.role);

  return (
    <div>
      <div
        style={{ maxWidth: 720 }}
      >
        <div style={{ marginBottom: 28 }}>
          <h1
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: "var(--brand-text)",
              marginBottom: 4,
            }}
          >
            Settings
          </h1>
          <p
            style={{ color: "var(--brand-text-muted)", fontSize: 14 }}
          >
            Settings that apply to your whole business account
          </p>
        </div>

        {/* Personal settings moved to the profile page */}
        <a
          href="/profile"
          className="mb-5 flex items-center justify-between gap-4 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 text-sm transition-colors hover:border-[var(--brand-accent)]/50"
        >
          <span>
            <span className="block font-bold">Your profile</span>
            <span className="text-[var(--brand-text-muted)]">Photo, name, phone, appearance and password live on your profile.</span>
          </span>
          <span className="font-semibold text-[var(--brand-accent)]">Open →</span>
        </a>

        {/* Account-level iCal switch — owners only */}
        {canManageSync && account && (
          <div className="mb-5 rounded-2xl bg-[var(--brand-surface)] p-7 shadow-[0_2px_12px_rgba(0,0,0,0.06)]">
            <div className="flex items-start justify-between gap-6">
              <div>
                <h2 className="mb-1 text-base font-bold">
                  Calendar sync (iCal)
                </h2>
                <p className="text-[13px] text-[var(--brand-text-muted)]">
                  Sync bookings with Airbnb and other sites using iCal links.
                  Turn this off if you take bookings only through Integrio:
                  iCal links, the iCal Sync page and auto-sync will be hidden.
                  Your saved iCal URLs are kept.
                </p>
                {icalError && (
                  <p className="mt-2 text-[13px] text-[var(--danger)]">{icalError}</p>
                )}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={icalEnabled}
                aria-label="Use iCal calendar sync"
                disabled={savingIcal}
                onClick={handleIcalToggle}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${
                  icalEnabled ? "bg-[var(--brand-accent)]" : "bg-[var(--line-2)]"
                }`}
              >
                <span
                  className={`absolute top-[3px] size-[18px] rounded-full bg-white shadow transition-[left] ${
                    icalEnabled ? "left-[23px]" : "left-[3px]"
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {/* iCal Auto-Sync section — owners only, when iCal is on */}
        {canManageSync && icalEnabled && (
          <div
            style={{
              background: "var(--brand-surface, white)",
              borderRadius: 16,
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              padding: "28px 28px",
              marginBottom: 20,
            }}
          >
            <div style={{ marginBottom: 20 }}>
              <h2
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: "var(--brand-text)",
                  marginBottom: 4,
                }}
              >
                iCal Auto-Sync
              </h2>
              <p
                style={{
                  fontSize: 13,
                  color: "var(--brand-text-muted)",
                }}
              >
                Automatically pull bookings from Airbnb every few hours instead
                of syncing manually from the iCal page
              </p>
            </div>

            {icalLoading ? (
              <p
                style={{
                  fontSize: 13,
                  color: "var(--brand-text-muted)",
                }}
              >
                Loading units…
              </p>
            ) : icalProperties.length === 0 ? (
              <p
                style={{
                  fontSize: 13,
                  color: "var(--brand-text-muted)",
                }}
              >
                No units found.
              </p>
            ) : (
              <div
                style={{ display: "flex", flexDirection: "column", gap: 16 }}
              >
                {icalProperties.map((p, i) => (
                  <div
                    key={p.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      paddingBottom: 16,
                      borderBottom:
                        i < icalProperties.length - 1
                          ? "1px solid var(--brand-border)"
                          : "none",
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: "var(--brand-text)",
                        }}
                      >
                        {p.name}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--brand-text-muted)",
                          marginTop: 2,
                        }}
                      >
                        {!p.airbnbIcalUrl
                          ? "No Airbnb iCal URL set — add one on the iCal page"
                          : p.lastSyncedAt
                          ? `Last synced ${new Date(
                              p.lastSyncedAt
                            ).toLocaleString("en-PH")}${
                              p.lastSyncStatus === "error"
                                ? " — last attempt failed"
                                : ""
                            }`
                          : "Never synced yet"}
                      </div>
                    </div>

                    <button
                      disabled={!p.airbnbIcalUrl || togglingId === p.id}
                      onClick={() => toggleAutoSync(p.id, p.autoSyncEnabled)}
                      style={{
                        width: 44,
                        height: 24,
                        borderRadius: 999,
                        border: "none",
                        background: p.autoSyncEnabled
                          ? "var(--brand-accent)"
                          : "var(--brand-border)",
                        position: "relative",
                        cursor: !p.airbnbIcalUrl ? "not-allowed" : "pointer",
                        opacity: !p.airbnbIcalUrl
                          ? 0.5
                          : togglingId === p.id
                          ? 0.6
                          : 1,
                        transition: "background 0.15s",
                        flexShrink: 0,
                      }}
                      aria-label={`Toggle auto-sync for ${p.name}`}
                    >
                      <span
                        style={{
                          position: "absolute",
                          top: 3,
                          left: p.autoSyncEnabled ? 23 : 3,
                          width: 18,
                          height: 18,
                          borderRadius: "50%",
                          background: "var(--brand-surface)",
                          boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
                          transition: "left 0.15s",
                        }}
                      />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
