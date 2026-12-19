// Server-only helpers for API routes: read the signed-in user from the
// auth cookie, enforce roles, and look up account-level settings.
import { NextRequest, NextResponse } from "next/server";
import { verifyToken, type TokenPayload } from "@/lib/auth";
import { canAccess, normalizeRole, type Role } from "@/lib/roles";
import { ACCOUNT_FEATURES, FEATURE_KEYS, featureOn, type AccountFeature } from "@/lib/account-features";
import { supabaseAdmin } from "@/lib/supabase-server";

async function readToken(req: NextRequest): Promise<TokenPayload | null> {
  const token = req.cookies.get("auth-token")?.value;
  return token ? verifyToken(token) : null;
}

/**
 * The signed-in user, checked against the database on every call: null when
 * the token is bad, or the user is gone, revoked or suspended (or their
 * owner's account is). role and name are the current ones on file.
 */
export async function getSession(req: NextRequest): Promise<TokenPayload | null> {
  const token = await readToken(req);
  if (!token) return null;
  const live = await liveUser(token.id);
  if (!live) return null;
  return { ...token, role: live.role as TokenPayload["role"], name: live.name };
}

interface LiveUser {
  id: string;
  name: string;
  role: string;
  ownerId: string;
}

/**
 * The user as the database has them now. A signed token stays valid for days,
 * so this is what makes revoking, suspending or changing a role take effect
 * at once: null when the user is gone, revoked or suspended, or their
 * owner's account is suspended.
 */
async function liveUser(id: string): Promise<LiveUser | null> {
  const { data: user, error } = await supabaseAdmin.from("User").select("*").eq("id", id).maybeSingle();
  if (error || !user) return null;
  if (user.active === false || user.status === "revoked" || user.status === "suspended") return null;
  const ownerId: string = user.owner_id ?? user.id;
  if (ownerId !== user.id) {
    const { data: owner } = await supabaseAdmin.from("User").select("status, active").eq("id", ownerId).maybeSingle();
    if (!owner || owner.status === "suspended" || owner.active === false) return null;
  }
  return { id: user.id, name: user.name, role: user.role, ownerId };
}

/**
 * Returns the session when the caller has one of `roles`, otherwise a
 * ready-to-return 401/403 response.
 */
export async function requireApiRole(
  req: NextRequest,
  roles: Role[]
): Promise<{ session: TokenPayload; error?: never } | { session?: never; error: NextResponse }> {
  const session = await getSession(req);
  if (!session) {
    return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  }
  const role = normalizeRole(session.role);
  if (!role || !roles.includes(role)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session };
}

/** The owner account a user belongs to (owners are their own account). */
export async function getAccountOwnerId(userId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from("User")
    .select("owner_id")
    .eq("id", userId)
    .maybeSingle();
  return data?.owner_id ?? userId;
}

/**
 * Whether a feature is switched on for an owner account. Falls back to the
 * feature's default on any error, a missing column or a missing row.
 */
export async function isFeatureEnabled(
  ownerId: string | null | undefined,
  feature: AccountFeature
): Promise<boolean> {
  const { column, defaultOn } = ACCOUNT_FEATURES[feature];
  if (!ownerId) return defaultOn;
  const { data, error } = await supabaseAdmin.from("User").select(column).eq("id", ownerId).maybeSingle();
  if (error || !data) return defaultOn;
  return featureOn(data as Record<string, unknown>, feature);
}

/**
 * Every feature switch for an owner account, from one query. Selects the
 * whole row so a column that isn't there yet (migration not run) only
 * falls back for that feature instead of failing the query.
 */
export async function getAccountFeatures(
  ownerId: string | null | undefined
): Promise<Record<AccountFeature, boolean>> {
  let row: Record<string, unknown> | null = null;
  if (ownerId) {
    const { data, error } = await supabaseAdmin.from("User").select("*").eq("id", ownerId).maybeSingle();
    if (!error && data) row = data;
  }
  return Object.fromEntries(FEATURE_KEYS.map((f) => [f, featureOn(row, f)])) as Record<AccountFeature, boolean>;
}

/** Whether iCal / Airbnb sync is on for an account (default on). */
export function isIcalEnabled(ownerId: string | null | undefined): Promise<boolean> {
  return isFeatureEnabled(ownerId, "ical");
}

/** Whether the platform admin has switched commissions on (default off). */
export function isCommissionEnabled(ownerId: string | null | undefined): Promise<boolean> {
  return isFeatureEnabled(ownerId, "commission");
}

export async function logAdminAction(
  admin: TokenPayload,
  action: string,
  target?: { id?: string | null; name?: string | null },
  details?: Record<string, unknown>
) {
  // Never let a logging failure break the admin action itself.
  await supabaseAdmin
    .from("AdminAuditLog")
    .insert({
      admin_id: admin.id,
      admin_name: admin.name,
      action,
      target_id: target?.id ?? null,
      target_name: target?.name ?? null,
      details: details ?? null,
    })
    .then(
      () => undefined,
      () => undefined
    );
}

export interface Account {
  /** The signed-in user. */
  userId: string;
  /** The business account (owner) they belong to. */
  ownerId: string;
  role: string;
  name: string;
}

/**
 * Who is calling, taken from the auth cookie. API routes use this instead
 * of any owner_id / userId the browser sends, which can't be trusted.
 */
export async function getAccount(req: NextRequest): Promise<Account | null> {
  const token = await readToken(req);
  if (!token) return null;
  const live = await liveUser(token.id);
  if (!live) return null;
  // Role, name and account come from the database, not the token. The proxy
  // checked ROUTE_ROLES against the cookie's role; check again with the live
  // one, so someone whose role was lowered can't keep using the old cookie.
  if (!canAccess(live.role, req.nextUrl.pathname)) return null;
  return { userId: live.id, ownerId: live.ownerId, role: live.role, name: live.name };
}

export function notSignedIn() {
  return NextResponse.json({ error: "Not signed in" }, { status: 401 });
}

export function notFound(what = "Not found") {
  return NextResponse.json({ error: what }, { status: 404 });
}

export async function ownsProperty(ownerId: string, propertyId: string | null) {
  if (!propertyId) return false;
  const { data } = await supabaseAdmin
    .from("Property")
    .select("owner_id")
    .eq("id", propertyId)
    .maybeSingle();
  return data?.owner_id === ownerId;
}

/**
 * For add-on API routes: the caller's account when they're signed in, have
 * one of `roles` (if given) and the feature is on for their account;
 * otherwise a ready-to-return 401/403 response.
 */
export async function requireFeature(
  req: NextRequest,
  feature: AccountFeature,
  roles?: Role[]
): Promise<{ account: Account; error?: never } | { account?: never; error: NextResponse }> {
  const account = await getAccount(req);
  if (!account) return { error: notSignedIn() };
  if (roles) {
    const role = normalizeRole(account.role);
    if (!role || !roles.includes(role)) {
      return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
    }
  }
  if (!(await isFeatureEnabled(account.ownerId, feature))) {
    return {
      error: NextResponse.json(
        { error: `${ACCOUNT_FEATURES[feature].label} is turned off for this account.` },
        { status: 403 }
      ),
    };
  }
  return { account };
}
