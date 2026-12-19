// Helpers shared by the /api/admin routes.
import { normalizeRole, OWNER_ROLES } from "@/lib/roles";
import { ACCOUNT_FEATURES, FEATURE_KEYS, featureOn, type FeatureColumn } from "@/lib/account-features";

/** Raw role values that mark the head of a business account. */
export function isAccountOwner(u: { id: string; role: string; owner_id: string | null }) {
  const r = normalizeRole(u.role);
  // CO_OWNER belongs to another owner's account, so it isn't an account head.
  return !!r && OWNER_ROLES.includes(r) && r !== "CO_OWNER" && (!u.owner_id || u.owner_id === u.id);
}

/** Fields that are safe to send to the admin UI (never the password hash). */
export function publicUser(u: Record<string, unknown>) {
  return {
    id: u.id as string,
    name: (u.name as string) ?? "",
    email: (u.email as string) ?? "",
    username: (u.username as string | null) ?? null,
    role: u.role as string,
    status: (u.status as string | null) ?? "active",
    owner_id: (u.owner_id as string | null) ?? null,
    createdAt: (u.createdAt as string | null) ?? null,
    // ical_enabled, pos_enabled, … one per account feature.
    ...(Object.fromEntries(FEATURE_KEYS.map((f) => [ACCOUNT_FEATURES[f].column, featureOn(u, f)])) as Record<
      FeatureColumn,
      boolean
    >),
  };
}
