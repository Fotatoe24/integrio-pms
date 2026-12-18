// Business accounts (an owner plus their staff and properties).
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { logAdminAction, requireApiRole } from "@/lib/server-session";
import { ACCOUNT_FEATURES, type AccountFeature } from "@/lib/account-features";
import { isAccountOwner, publicUser } from "../shared";

/** Admin actions that flip an account feature. */
const FEATURE_ACTIONS: Record<string, AccountFeature> = {
  set_ical: "ical",
  set_commission: "commission",
  set_pos: "pos",
  set_banquet: "banquet",
};

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const [users, properties] = await Promise.all([
    supabaseAdmin.from("User").select("*"),
    supabaseAdmin.from("Property").select("id, owner_id"),
  ]);
  if (users.error) {
    return NextResponse.json({ error: users.error.message }, { status: 500 });
  }

  const all = (users.data ?? []).map(publicUser);
  const props = properties.data ?? [];

  const accounts = all.filter(isAccountOwner).map((o) => ({
    ...o,
    staff: all.filter((u) => u.owner_id === o.id && u.id !== o.id),
    propertyCount: props.filter((p) => p.owner_id === o.id).length,
  }));

  accounts.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return NextResponse.json({ accounts });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const { id, action, value } = await req.json();
  const { data: owner } = await supabaseAdmin
    .from("User")
    .select("id, name, role, owner_id")
    .eq("id", id)
    .maybeSingle();
  if (!owner || !isAccountOwner(owner)) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  const feature = FEATURE_ACTIONS[action as string];
  let update: Record<string, unknown>;
  if (action === "suspend") update = { status: "suspended" };
  else if (action === "reactivate") update = { status: "active" };
  else if (feature && typeof value === "boolean") update = { [ACCOUNT_FEATURES[feature].column]: value };
  else return NextResponse.json({ error: "Unknown action" }, { status: 400 });

  const { error } = await supabaseAdmin.from("User").update(update).eq("id", id);
  if (error) {
    const missing = !!feature && error.message.includes(ACCOUNT_FEATURES[feature].column);
    return NextResponse.json(
      { error: missing ? `Run ${ACCOUNT_FEATURES[feature].migration} in Supabase first.` : error.message },
      { status: missing ? 400 : 500 }
    );
  }

  // e.g. ical_on, commission_off, pos_on, banquet_off
  await logAdminAction(auth.session, feature ? `${feature}_${value ? "on" : "off"}` : action, {
    id: owner.id,
    name: owner.name,
  });
  return NextResponse.json({ success: true });
}
