"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Search } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { normalizeRole, roleLabel } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";
import { adminCached, adminFetch, Card, ConfirmDialog, ErrorBanner, FilterChips, formatDate, PageTitle, StatusPill, useToast } from "../ui";
import { Pagination, usePagination } from "@/components/ui/Pagination";

type UsersResponse = { users: AdminUser[]; assignableRoles: string[] };

interface AdminUser {
  id: string;
  name: string;
  email: string;
  username: string | null;
  role: string;
  status: string;
  createdAt: string | null;
  accountName: string | null;
}

export default function AdminUsersPage() {
  // Start from the cached list (this page only renders in the browser).
  const [users, setUsers] = useState<AdminUser[] | null>(
    () => adminCached<UsersResponse>("/api/admin/users")?.users ?? null
  );
  const [roles, setRoles] = useState<string[]>(
    () => adminCached<UsersResponse>("/api/admin/users")?.assignableRoles ?? []
  );
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "invited" | "suspended" | "revoked">("all");
  const [confirming, setConfirming] = useState<{ user: AdminUser; action: "reset" | "revoke" } | null>(null);
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reset, setReset] = useState<{ name: string; password: string } | null>(null);
  const meId = getCurrentUser()?.id;

  const load = useCallback(() => {
    adminFetch<UsersResponse>("/api/admin/users").then(
      (d) => {
        setUsers(d.users);
        setRoles(d.assignableRoles);
      },
      (e) => setError(e.message)
    );
  }, []);

  useEffect(load, [load]);

  async function patch(u: AdminUser, action: string, value?: string) {
    setBusyId(u.id);
    setError("");
    try {
      const res = await adminFetch<{ tempPassword?: string }>("/api/admin/users", {
        method: "PATCH",
        body: JSON.stringify({ id: u.id, action, value }),
      });
      if (res.tempPassword) setReset({ name: u.name, password: res.tempPassword });
      else if (action === "set_status") toast.show(value === "revoked" ? `Access revoked for ${u.name}` : `Access restored for ${u.name}`);
      else if (action === "set_role") toast.show(`${u.name} is now ${roleLabel(value!)}`);
      setUsers((prev) =>
        prev?.map((x) =>
          x.id !== u.id
            ? x
            : action === "set_role"
            ? { ...x, role: value! }
            : action === "set_status"
            ? { ...x, status: value! }
            : x
        ) ?? null
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
    setBusyId(null);
    setConfirming(null);
  }

  const q = query.trim().toLowerCase();
  const shown = (users ?? []).filter((u) => {
    if (roleFilter !== "all" && normalizeRole(u.role) !== normalizeRole(roleFilter)) return false;
    if (statusFilter !== "all" && u.status !== statusFilter) return false;
    return (
      !q ||
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.username ?? "").toLowerCase().includes(q) ||
      (u.accountName ?? "").toLowerCase().includes(q)
    );
  });
  const pager = usePagination(shown, query + "|" + roleFilter + "|" + statusFilter, 25);
  const countOf = (s: string) => (users ? users.filter((u) => u.status === s).length : undefined);

  return (
    <div>
      <PageTitle title="Users" subtitle="Everyone who can sign in to Integrio" />
      <ErrorBanner message={error} />

      {reset && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--green)]/30 bg-[var(--green)]/10 px-4 py-3 text-sm">
          <span>
            Temporary password for <b>{reset.name}</b>:{" "}
            <code className="rounded bg-[var(--brand-surface)] px-2 py-0.5 font-mono text-[13px]">{reset.password}</code>
            <span className="text-[var(--brand-text-muted)]"> · they&apos;ll be asked to change it at next sign-in. It won&apos;t be shown again.</span>
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              className="btn-owner"
              onClick={() => navigator.clipboard.writeText(reset.password).then(() => toast.show("Password copied"), () => toast.show("Couldn't copy. Select it and copy instead.", "error"))}
            >
              Copy
            </button>
            <button type="button" className="btn-owner ghost-owner" onClick={() => setReset(null)}>
              Done
            </button>
          </span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="relative block w-full max-w-sm">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, username or account"
            aria-label="Search users"
            className="w-full rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] py-2.5 pl-10 pr-3 text-sm outline-none focus:border-[var(--brand-accent)]"
          />
        </label>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          aria-label="Filter by role"
          className="rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] px-3 py-2.5 text-sm"
        >
          <option value="all">All roles</option>
          <option value="SUPER_ADMIN">Platform admin</option>
          {roles.map((r) => (
            <option key={r} value={r}>{roleLabel(r)}</option>
          ))}
        </select>
        <FilterChips
          label="Filter by status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={(
            [
              { value: "all", label: "All", count: users?.length },
              { value: "active", label: "Active", count: countOf("active") },
              { value: "invited", label: "Invited", count: countOf("invited") },
              { value: "suspended", label: "Suspended", count: countOf("suspended") },
              { value: "revoked", label: "Revoked", count: countOf("revoked") },
            ] as const
          ).filter((o) => o.value === "all" || o.value === statusFilter || o.count !== 0)}
        />
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-[var(--brand-border)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
              <th className="px-5 py-3">User</th>
              <th className="px-3 py-3">Account</th>
              <th className="px-3 py-3">Role</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3">Joined</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--brand-border)]">
            {!users ? (
              <tr>
                <td colSpan={6} className="p-5">
                  <div className="h-24 animate-pulse rounded-xl bg-[var(--bg-2)]" />
                </td>
              </tr>
            ) : shown.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-[var(--brand-text-muted)]">
                  No users match.
                </td>
              </tr>
            ) : (
              pager.pageItems.map((u) => {
                const locked = u.id === meId || normalizeRole(u.role) === "SUPER_ADMIN";
                const busy = busyId === u.id;
                return (
                  <tr key={u.id}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.name} size={34} />
                        <div className="min-w-0">
                          <div className="font-semibold">
                            {u.name}
                            {u.id === meId && <span className="ml-1.5 text-xs font-normal text-[var(--brand-text-muted)]">(you)</span>}
                          </div>
                          <div className="text-xs text-[var(--brand-text-muted)]">
                            {u.email}{u.username ? ` · @${u.username}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-[var(--brand-text-muted)]">{u.accountName ?? "—"}</td>
                    <td className="px-3 py-3">
                      {locked ? (
                        roleLabel(u.role)
                      ) : (
                        <select
                          value={roles.find((r) => normalizeRole(r) === normalizeRole(u.role)) ?? u.role}
                          disabled={busy}
                          onChange={(e) => patch(u, "set_role", e.target.value)}
                          aria-label={`Role for ${u.name}`}
                          className="rounded-lg border border-[var(--brand-border)] bg-[var(--brand-surface)] px-2 py-1"
                        >
                          {roles.map((r) => (
                            <option key={r} value={r}>{roleLabel(r)}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="px-3 py-3"><StatusPill status={u.status} /></td>
                    <td className="px-3 py-3 text-[var(--brand-text-muted)]">{formatDate(u.createdAt)}</td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirming({ user: u, action: "reset" })}
                          className="btn-owner"
                          title="Reset password"
                        >
                          <KeyRound size={14} />
                          Reset
                        </button>
                        {!locked &&
                          (u.status === "revoked" ? (
                            <button type="button" disabled={busy} onClick={() => patch(u, "set_status", "active")} className="btn-owner">
                              Restore
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirming({ user: u, action: "revoke" })}
                              className="btn-owner text-[var(--danger)]!"
                            >
                              Revoke
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </Card>
      <Pagination pager={pager} noun="users" />

      {confirming && (
        <ConfirmDialog
          title={confirming.action === "reset" ? `Reset ${confirming.user.name}'s password?` : `Revoke access for ${confirming.user.name}?`}
          danger={confirming.action === "revoke"}
          confirmLabel={confirming.action === "reset" ? "Reset password" : "Revoke access"}
          busy={busyId === confirming.user.id}
          onClose={() => setConfirming(null)}
          onConfirm={() =>
            confirming.action === "reset"
              ? patch(confirming.user, "reset_password")
              : patch(confirming.user, "set_status", "revoked")
          }
          body={
            confirming.action === "reset"
              ? "Their current password stops working. You'll get a one-time temporary password to pass on; they'll choose a new one when they sign in."
              : "They won't be able to sign in until you restore access. Nothing they created is deleted."
          }
        />
      )}
      {toast.node}
    </div>
  );
}
