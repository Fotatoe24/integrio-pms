import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { requireApiRole } from "@/lib/server-session";
import { ACCOUNT_FEATURES, FEATURE_KEYS } from "@/lib/account-features";
import { isAccountOwner, publicUser } from "../shared";

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const [users, properties, bookings, audit] = await Promise.all([
    supabaseAdmin.from("User").select("*"),
    supabaseAdmin
      .from("Property")
      .select("id, name, owner_id, airbnbIcalUrl, autoSyncEnabled, lastSyncedAt, lastSyncStatus"),
    supabaseAdmin.from("Booking").select("id", { count: "exact", head: true }),
    supabaseAdmin
      .from("AdminAuditLog")
      .select("*")
      .order("createdAt", { ascending: false })
      .limit(25),
  ]);

  if (users.error) {
    return NextResponse.json({ error: users.error.message }, { status: 500 });
  }

  const all = (users.data ?? []).map(publicUser);
  const owners = all.filter(isAccountOwner);
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  const props = properties.data ?? [];

  const syncIssues = props
    .filter((p) => p.lastSyncStatus === "error")
    .map((p) => ({
      id: p.id,
      name: p.name,
      ownerName: ownerName.get(p.owner_id) ?? "Unassigned",
      lastSyncedAt: p.lastSyncedAt,
    }));

  return NextResponse.json({
    counts: {
      accounts: owners.length,
      suspended: owners.filter((o) => o.status === "suspended").length,
      users: all.length,
      properties: props.length,
      bookings: bookings.count ?? 0,
      icalOff: owners.filter((o) => !o.ical_enabled).length,
      autoSync: props.filter((p) => p.autoSyncEnabled && p.airbnbIcalUrl).length,
      unassignedProperties: props.filter((p) => !p.owner_id).length,
    },
    // How many accounts have each feature on (switch states only, no business data).
    features: FEATURE_KEYS.map((f) => ({
      feature: f,
      on: owners.filter((o) => (o as Record<string, unknown>)[ACCOUNT_FEATURES[f].column] === true).length,
    })),
    syncIssues,
    // Missing until the migration creates the table; show an empty list.
    audit: audit.error ? [] : audit.data ?? [],
    auditAvailable: !audit.error,
  });
}
