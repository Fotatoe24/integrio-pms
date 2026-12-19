// Account-level settings shared by an owner and their staff.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isOwnerRole, OWNER_ROLES } from "@/lib/roles";
import { getAccountFeatures, getAccountOwnerId, getSession, requireApiRole } from "@/lib/server-session";
import { FEATURE_KEYS, settingsKey } from "@/lib/account-features";

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const ownerId = await getAccountOwnerId(session.id);
  const features = await getAccountFeatures(ownerId);
  return NextResponse.json({
    // icalEnabled, commissionEnabled, posEnabled, … one per account feature.
    // All but iCal are switched by the platform admin only (PATCH below can't).
    ...Object.fromEntries(FEATURE_KEYS.map((f) => [settingsKey(f), features[f]])),
    canEdit: isOwnerRole(session.role),
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiRole(req, OWNER_ROLES);
  if (auth.error) return auth.error;

  const { icalEnabled } = await req.json();
  if (typeof icalEnabled !== "boolean") {
    return NextResponse.json({ error: "icalEnabled must be true or false" }, { status: 400 });
  }

  const ownerId = await getAccountOwnerId(auth.session.id);
  const { error } = await supabaseAdmin
    .from("User")
    .update({ ical_enabled: icalEnabled })
    .eq("id", ownerId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ icalEnabled });
}
