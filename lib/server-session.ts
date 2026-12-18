// Server-only helpers for API routes: read the signed-in user from the
// auth cookie, enforce roles, and look up account-level settings.
import { NextRequest, NextResponse } from "next/server";
import { verifyToken, type TokenPayload } from "@/lib/auth";
import { normalizeRole, type Role } from "@/lib/roles";
import { supabaseAdmin } from "@/lib/supabase-server";

export async function getSession(req: NextRequest): Promise<TokenPayload | null> {
  const token = req.cookies.get("auth-token")?.value;
  return token ? verifyToken(token) : null;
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
 * Whether iCal / Airbnb sync is switched on for an owner account.
 * Defaults to true, including before the ical_enabled column exists.
 */
export async function isIcalEnabled(ownerId: string | null | undefined): Promise<boolean> {
  if (!ownerId) return true;
  const { data, error } = await supabaseAdmin
    .from("User")
    .select("ical_enabled")
    .eq("id", ownerId)
    .maybeSingle();
  if (error || !data) return true;
  return data.ical_enabled !== false;
}

/**
 * Whether the platform admin has switched commissions on for an owner
 * account. Off by default, including before the column exists.
 */
export async function isCommissionEnabled(ownerId: string | null | undefined): Promise<boolean> {
  if (!ownerId) return false;
  const { data, error } = await supabaseAdmin
    .from("User")
    .select("commission_enabled")
    .eq("id", ownerId)
    .maybeSingle();
  if (error || !data) return false;
  return data.commission_enabled === true;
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
  const session = await getSession(req);
  if (!session) return null;
  return {
    userId: session.id,
    ownerId: await getAccountOwnerId(session.id),
    role: session.role,
    name: session.name,
  };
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
