"use client";

import { Btn, Field, Modal, Notice, inputClass } from "@/components/addon-ui";
import React, { useState } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { useOwnerData } from "../OwnerDataContext";
import { useConfirm, useToast } from "@/components/feedback";
import { ROLE_COLORS, STATUS_COLORS, formatDateTime } from "../ownerStyles";
import { ROLES, Employee } from "../types";

export default function OwnerEmployeesPage() {
  const { employees, inviteEmployee, resendInvite, revokeEmployee, reactivateEmployee, removeEmployee } = useOwnerData();
  const confirm = useConfirm();
  const toast = useToast();
  const [resend, setResend] = useState<{ id: string; text: string; ok: boolean } | null>(null);

  async function handleResend(emp: Employee) {
    setResend({ id: emp.id, text: "Sending…", ok: true });
    const r = await resendInvite(emp);
    setResend({ id: emp.id, text: r.ok ? `New invite sent to ${emp.email}` : r.error || "Couldn't resend.", ok: r.ok });
  }

  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("booker");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteSuccess, setInviteSuccess] = useState("");

  async function handleInvite() {
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    setInviting(true);
    setInviteError("");
    setInviteSuccess("");

    const result = await inviteEmployee({ name: inviteName, email: inviteEmail, role: inviteRole });
    if (!result.ok) {
      setInviteError(result.error || "Failed to send invite.");
    } else {
      setInviteSuccess(`Invite sent to ${inviteEmail}`);
      setInviteName("");
      setInviteEmail("");
      setInviteRole("booker");
      setTimeout(() => {
        setShowInviteForm(false);
        setInviteSuccess("");
      }, 2000);
    }
    setInviting(false);
  }

  async function handleRevoke(emp: Employee) {
    const ok = await confirm({
      title: `Revoke access for ${emp.name}?`,
      body: "They won't be able to sign in until you reactivate them. Their records stay as they are.",
      confirmLabel: "Revoke access",
    });
    if (!ok) return;
    const r = await revokeEmployee(emp);
    toast(r.ok ? `${emp.name} can no longer sign in` : r.error || "Couldn't revoke access.", { tone: r.ok ? "ok" : "error" });
  }

  async function handleReactivate(emp: Employee) {
    const r = await reactivateEmployee(emp);
    toast(r.ok ? `${emp.name} can sign in again` : r.error || "Couldn't reactivate.", { tone: r.ok ? "ok" : "error" });
  }

  async function handleRemove(emp: Employee) {
    const ok = await confirm({
      title: `Remove ${emp.name} for good?`,
      body: "This deletes their login and can't be undone. To stop them signing in but keep the account, revoke access instead.",
      confirmLabel: `Remove ${emp.name}`,
      danger: true,
    });
    if (!ok) return;
    const r = await removeEmployee(emp);
    toast(r.ok ? `${emp.name} removed` : r.error || "Couldn't remove.", { tone: r.ok ? "ok" : "error" });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Btn
          variant="primary"
          onClick={() => {
            setShowInviteForm(true);
            setInviteError("");
            setInviteSuccess("");
          }}
        >
          <Plus size={16} aria-hidden /> Invite employee
        </Btn>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {employees.length === 0 ? (
          <div
            style={{
              background: "var(--brand-surface)",
              borderRadius: 20,
              padding: 60,
              textAlign: "center",
              boxShadow: "var(--shadow-s)",
              border: "1px solid var(--brand-border)",
            }}
          >
            <div style={{ fontSize: 48, marginBottom: 16 }}>👥</div>
            <h3 style={{ color: "var(--brand-text)", marginBottom: 8 }}>No employees yet</h3>
            <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>
              Invite your first team member using the button above.
            </p>
          </div>
        ) : (
          employees.map((emp) => (
            <div
              key={emp.id}
              style={{
                background: "var(--brand-surface)",
                borderRadius: 20,
                boxShadow: "var(--shadow-s)",
                border: "1px solid var(--brand-border)",
                padding: "20px 24px",
                opacity: emp.status === "revoked" ? 0.6 : 1,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <div className="m-av-owner" style={{ width: 44, height: 44, fontSize: 18 }}>
                    {emp.name.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, color: "var(--brand-text)", fontSize: 15, marginBottom: 3 }}>{emp.name}</div>
                    <div style={{ fontSize: 13, color: "var(--brand-text-muted)" }}>{emp.email}</div>
                    {emp.invited_at && emp.status === "invited" && (
                      <div style={{ fontSize: 11, color: "var(--amber)", marginTop: 2 }}>
                        Invited {formatDateTime(emp.invited_at)} · Hasn&apos;t set a password yet
                      </div>
                    )}
                    {emp.status === "invited" && (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => handleResend(emp)}
                          disabled={resend?.id === emp.id && resend.text === "Sending…"}
                          style={{
                            padding: "4px 12px",
                            borderRadius: 8,
                            fontSize: 12,
                            fontWeight: 700,
                            border: "1px solid var(--brand-border)",
                            background: "transparent",
                            color: "var(--brand-accent)",
                            cursor: "pointer",
                          }}
                        >
                          Resend invite
                        </button>
                        {resend?.id === emp.id && (
                          <span role="status" style={{ fontSize: 12, color: resend.ok ? "var(--brand-text-muted)" : "var(--danger)" }}>
                            {resend.text}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span
                    style={{
                      padding: "4px 12px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 700,
                      background: ROLE_COLORS[emp.role]?.bg,
                      color: ROLE_COLORS[emp.role]?.color,
                    }}
                  >
                    {emp.role}
                  </span>
                  <span
                    style={{
                      padding: "4px 12px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 700,
                      background: STATUS_COLORS[emp.status]?.bg,
                      color: STATUS_COLORS[emp.status]?.color,
                    }}
                  >
                    {emp.status}
                  </span>
                  {emp.status === "revoked" ? (
                    <button
                      onClick={() => handleReactivate(emp)}
                      style={{
                        padding: "6px 14px",
                        borderRadius: 10,
                        fontSize: 12,
                        fontWeight: 700,
                        border: "1px solid var(--ok-line)",
                        background: "var(--ok-bg)",
                        color: "var(--green)",
                        cursor: "pointer",
                      }}
                    >
                      Reactivate
                    </button>
                  ) : (
                    <button
                      onClick={() => handleRevoke(emp)}
                      style={{
                        padding: "6px 14px",
                        borderRadius: 10,
                        fontSize: 12,
                        fontWeight: 700,
                        border: "1px solid var(--warn-line)",
                        background: "var(--warn-bg)",
                        color: "var(--amber)",
                        cursor: "pointer",
                      }}
                    >
                      Revoke
                    </button>
                  )}
                  {/* Permanent removal sits in a menu, away from Revoke. */}
                  <details className="relative">
                    <summary
                      aria-label={`More actions for ${emp.name}`}
                      title="More actions"
                      className="grid size-11 cursor-pointer list-none place-items-center rounded-xl text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] [&::-webkit-details-marker]:hidden"
                    >
                      <MoreHorizontal size={18} />
                    </summary>
                    <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-1 shadow-[var(--shadow)]">
                      <button
                        type="button"
                        onClick={(e) => {
                          (e.currentTarget.closest("details") as HTMLDetailsElement).open = false;
                          handleRemove(emp);
                        }}
                        className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/10"
                      >
                        Remove permanently…
                      </button>
                    </div>
                  </details>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {showInviteForm && (
        <Modal
          title="Invite an employee"
          onClose={() => setShowInviteForm(false)}
          error={inviteError}
          footer={
            <>
              <Btn onClick={() => setShowInviteForm(false)}>{inviteSuccess ? "Done" : "Cancel"}</Btn>
              <Btn
                variant="primary"
                onClick={handleInvite}
                disabled={inviting || !inviteName.trim() || !inviteEmail.trim()}
              >
                {inviting ? "Sending invite…" : "Send invite"}
              </Btn>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <Field label="Full name">
              <input
                type="text"
                autoComplete="off"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Maria Santos"
                className={inputClass}
              />
            </Field>
            <Field label="Email address" hint="They get a link to set their own password.">
              <input
                type="email"
                inputMode="email"
                autoComplete="off"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="maria@example.com"
                className={inputClass}
              />
            </Field>
            <Field label="Role">
              <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className={inputClass}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r.charAt(0).toUpperCase() + r.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
            {inviteSuccess && (
              <Notice tone="ok" className="mb-0">
                <span role="status">{inviteSuccess}</span>
              </Notice>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
