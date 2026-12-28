import { NextRequest, NextResponse } from "next/server";
import { syncErrorMessage, syncPropertyIcal, updateSyncStatus } from "@/lib/icalSync";
import { icalUrlProblem } from "@/lib/ical-url";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccountOwnerId, getSession, isIcalEnabled } from "@/lib/server-session";

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }

    const { propertyId, airbnbIcalUrl: bodyUrl } = await req.json();


    // Only sync properties that belong to the caller's account.
    const [{ data: property }, ownerId] = await Promise.all([
      supabaseAdmin
        .from("Property")
        .select("id, owner_id, airbnbIcalUrl")
        .eq("id", propertyId)
        .maybeSingle(),
      getAccountOwnerId(session.id),
    ]);
    if (!property || property.owner_id !== ownerId) {
      return NextResponse.json({ error: "Unit not found" }, { status: 404 });
    }
    const airbnbIcalUrl: string | null = bodyUrl || property.airbnbIcalUrl;
    if (!airbnbIcalUrl) {
      return NextResponse.json({ error: "No iCal URL provided" }, { status: 400 });
    }
    const problem = icalUrlProblem(airbnbIcalUrl);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    if (!(await isIcalEnabled(ownerId))) {
      return NextResponse.json(
        { error: "iCal sync is turned off for this account. Turn it on in Settings." },
        { status: 409 }
      );
    }

    try {
      const result = await syncPropertyIcal(propertyId, airbnbIcalUrl);
      await updateSyncStatus(propertyId, "success");
      return NextResponse.json({ success: true, ...result });
    } catch (err) {
      // The calendar site failed us (or its link did): say so on the unit too.
      const message = syncErrorMessage(err);
      await updateSyncStatus(propertyId, "error", message);
      return NextResponse.json({ error: message }, { status: 502 });
    }
  } catch (err) {
    return NextResponse.json({ error: syncErrorMessage(err) }, { status: 500 });
  }
}
