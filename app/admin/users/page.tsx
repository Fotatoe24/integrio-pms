"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Search } from "lucide-react";
import { normalizeRole, roleLabel } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";
import { adminCached, adminFetch, Card, ErrorBanner, formatDate, PageTitle, StatusPill } from "../ui";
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
  }

  const q = query.trim().toLowerCase();
  const shown = (users ?? []).filter((u) => {
    if (roleFilter !== "all" && normalizeRole(u.role) !== normalizeRole(roleFilter)) return false;
    return (
      !q ||
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.username ?? "").toLowerCase().includes(q) ||
      (u.accountName ?? "").toLowerCase().includes(q)
    );
  });
  const pager = usePagination(shown, query + "|" + roleFilter, 25);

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
            <button type="button" className="btn-owner" onClick={() => navigator.clipboard.writeText(reset.password)}>
              Copy
            </button>
            <button type="button" className="btn-owner ghost-owner" onClick={() => setReset(null)}>
              Done
            </button>
          </span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-3">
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
                      <div className="font-semibold">{u.name}</div>
                      <div className="text-xs text-[var(--brand-text-muted)]">
                        {u.email}{u.username ? ` · @${u.username}` : ""}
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
                          onClick={() => {
                            if (confirm(`Reset ${u.name}'s password? Their current password will stop working.`)) {
                              patch(u, "reset_password");
                            }
                          }}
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
                              onClick={() => {
                                if (confirm(`Revoke access for ${u.name}? They won't be able to sign in.`)) {
                                  patch(u, "set_status", "revoked");
                                }
                              }}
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
    </div>
  );
}
