import { NextRequest, NextResponse } from "next/server";
import { syncPropertyIcal, updateSyncStatus } from "@/lib/icalSync";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccountOwnerId, getSession, isIcalEnabled } from "@/lib/server-session";

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }

    const { propertyId, airbnbIcalUrl } = await req.json();

    if (!airbnbIcalUrl) {
      return NextResponse.json(
        { error: "No iCal URL provided" },
        { status: 400 }
      );
    }

    // Only sync properties that belong to the caller's account.
    const [{ data: property }, ownerId] = await Promise.all([
      supabaseAdmin
        .from("Property")
        .select("id, owner_id")
        .eq("id", propertyId)
        .maybeSingle(),
      getAccountOwnerId(session.id),
    ]);
    if (!property || property.owner_id !== ownerId) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    if (!(await isIcalEnabled(ownerId))) {
      return NextResponse.json(
        { error: "iCal sync is turned off for this account. Turn it on in Settings." },
        { status: 409 }
      );
    }

    const result = await syncPropertyIcal(propertyId, airbnbIcalUrl);
    await updateSyncStatus(propertyId, "success");

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
