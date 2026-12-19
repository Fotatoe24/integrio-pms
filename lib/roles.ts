// Single source of truth for roles, role home pages and route access.
// Dependency-free so it can be imported by proxy.ts, API routes and
// client components alike.

export type Role =
  | "SUPER_ADMIN"
  | "OWNER_ADMIN"
  | "CO_OWNER"
  | "HOUSEKEEPING"
  | "BOOKER"
  | "AUDITOR"
  | "ADMIN"
  | "STAFF";

// User.role rows are still written in the old lowercase form (signup writes
// "owner", the invite form writes "booker" / "auditor" / "housekeeping").
// Everything that checks a role goes through normalizeRole() so both forms
// behave the same.
const LEGACY_ROLES: Record<string, Role> = {
  super_admin: "SUPER_ADMIN",
  owner: "OWNER_ADMIN",
  co_owner: "CO_OWNER",
  booker: "BOOKER",
  auditor: "AUDITOR",
  housekeeping: "HOUSEKEEPING",
};

const ALL_ROLES: Role[] = [
  "SUPER_ADMIN",
  "OWNER_ADMIN",
  "CO_OWNER",
  "HOUSEKEEPING",
  "BOOKER",
  "AUDITOR",
  "ADMIN",
  "STAFF",
];

export function normalizeRole(role: string | null | undefined): Role | null {
  if (!role) return null;
  if ((ALL_ROLES as string[]).includes(role)) return role as Role;
  return LEGACY_ROLES[role.toLowerCase()] ?? null;
}

export const ROLE_HOME_ROUTES: Record<Role, string> = {
  SUPER_ADMIN: "/admin",
  OWNER_ADMIN: "/owner",
  CO_OWNER: "/owner",
  ADMIN: "/owner",
  BOOKER: "/dashboard",
  STAFF: "/dashboard",
  AUDITOR: "/auditor",
  HOUSEKEEPING: "/housekeeping",
};

export function homeRouteFor(role: string | null | undefined): string {
  const r = normalizeRole(role);
  return r ? ROLE_HOME_ROUTES[r] : "/login";
}

// Owner-level roles. Note "ADMIN" is a legacy alias for an owner account,
// not the platform admin (that is SUPER_ADMIN).
export const OWNER_ROLES: Role[] = ["OWNER_ADMIN", "CO_OWNER", "ADMIN"];
const OWNERS = OWNER_ROLES;

// Which roles can reach which routes. The longest matching prefix wins.
// A route not listed here is reachable by any signed-in user.
export const ROUTE_ROLES: Record<string, Role[]> = {
  "/admin": ["SUPER_ADMIN"],
  "/api/admin": ["SUPER_ADMIN"],
  "/owner": OWNERS,
  "/api/owner": OWNERS,
  "/api/invite-employee": OWNERS,
  "/api/bookings": [...OWNERS, "HOUSEKEEPING", "BOOKER", "STAFF"],
  "/api/payments": OWNERS,
  "/api/expense-notes": [...OWNERS, "AUDITOR", "HOUSEKEEPING", "BOOKER", "STAFF"],
  "/api/auditor": ["AUDITOR", ...OWNERS],
  "/api/housekeeping": ["HOUSEKEEPING", ...OWNERS],
  "/auditor": ["AUDITOR"],
  "/housekeeping": ["HOUSEKEEPING"],
  "/dashboard/financials": OWNERS,
  "/dashboard/reports": OWNERS,
  "/dashboard/collections": OWNERS,
  "/dashboard/bookings": [...OWNERS, "HOUSEKEEPING", "BOOKER", "STAFF"],
  "/dashboard/calendar": [...OWNERS, "HOUSEKEEPING", "BOOKER", "STAFF"],
  // Add-ons (also need the account feature switched on; API routes check it).
  "/pos": [...OWNERS, "BOOKER", "STAFF"],
  "/api/pos": [...OWNERS, "BOOKER", "STAFF"],
  "/pos/menu": OWNERS,
  "/api/pos/menu": OWNERS,
  "/banquets": [...OWNERS, "BOOKER", "STAFF"],
  "/api/banquets": [...OWNERS, "BOOKER", "STAFF"],
  "/api/banquets/venues": OWNERS,
  // Inventory: costs and setup are owner-only; counts include auditor and
  // housekeeping; the unit panel is for whoever restocks units.
  "/inventory": [...OWNERS, "BOOKER", "STAFF", "AUDITOR"],
  "/api/inventory": [...OWNERS, "BOOKER", "STAFF", "AUDITOR"],
  "/inventory/items": OWNERS,
  "/api/inventory/items": OWNERS,
  "/inventory/count": [...OWNERS, "AUDITOR", "HOUSEKEEPING"],
  "/api/inventory/counts": [...OWNERS, "AUDITOR", "HOUSEKEEPING"],
  "/api/inventory/unit": [...OWNERS, "BOOKER", "STAFF", "HOUSEKEEPING"],
  "/api/inventory/movements": [...OWNERS, "BOOKER", "STAFF", "AUDITOR", "HOUSEKEEPING"],
  // Staffing: everyone on the team has their own schedule under /staff;
  // setup and pay are owner-only. Routes for staff with manager flags
  // (can_schedule, …) check the flag in the handler.
  "/staff": [...OWNERS, "BOOKER", "STAFF", "AUDITOR", "HOUSEKEEPING"],
  "/api/staff": [...OWNERS, "BOOKER", "STAFF", "AUDITOR", "HOUSEKEEPING"],
  "/staff/settings": OWNERS,
  // Account-wide settings (iCal) belong to owners; everyone has /profile.
  "/settings": OWNERS,
};

function findRouteRule(pathname: string): string | null {
  let best: string | null = null;
  for (const route of Object.keys(ROUTE_ROLES)) {
    const matches = pathname === route || pathname.startsWith(route + "/");
    if (matches && (!best || route.length > best.length)) best = route;
  }
  return best;
}

export function canAccess(
  role: string | null | undefined,
  pathname: string
): boolean {
  const rule = findRouteRule(pathname);
  if (!rule) return true;
  const r = normalizeRole(role);
  return !!r && ROUTE_ROLES[rule].includes(r);
}

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Platform admin",
  OWNER_ADMIN: "Owner",
  CO_OWNER: "Co-owner",
  ADMIN: "Admin",
  BOOKER: "Booker",
  STAFF: "Staff",
  AUDITOR: "Auditor",
  HOUSEKEEPING: "Housekeeping",
};

export function isOwnerRole(role: string | null | undefined): boolean {
  const r = normalizeRole(role);
  return !!r && OWNER_ROLES.includes(r);
}

export function roleLabel(role: string | null | undefined): string {
  const r = normalizeRole(role);
  return r ? ROLE_LABELS[r] : role ?? "";
}
