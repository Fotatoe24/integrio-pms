import { NextRequest, NextResponse } from "next/server";
import {
  supabaseAdmin,
  syncErrorMessage,
  syncPropertyIcal,
  updateSyncStatus,
} from "@/lib/icalSync";
import { secretsMatch } from "@/lib/bot-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  // Fails closed: no CRON_SECRET (or one short enough to guess) means no cron
  // runs, and never "Bearer undefined".
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) {
    console.error("CRON_SECRET is missing or shorter than 16 characters; refusing the cron call.");
    return NextResponse.json({ error: "Cron isn't configured." }, { status: 503 });
  }
  const authHeader = req.headers.get("authorization") ?? "";
  if (!secretsMatch(authHeader, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: properties, error } = await supabaseAdmin
    .from("Property")
    .select("id, name, airbnbIcalUrl, owner_id")
    .eq("autoSyncEnabled", true)
    .not("airbnbIcalUrl", "is", null);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Skip accounts that switched iCal off. If the ical_enabled column
  // doesn't exist yet the query errors and nothing is skipped.
  const { data: disabledOwners } = await supabaseAdmin
    .from("User")
    .select("id")
    .eq("ical_enabled", false);
  const skip = new Set((disabledOwners ?? []).map((u) => u.id));

  const results = [];

  for (const property of (properties || []).filter((p) => !skip.has(p.owner_id))) {
    try {
      const result = await syncPropertyIcal(
        property.id,
        property.airbnbIcalUrl
      );
      await updateSyncStatus(property.id, "success");
      results.push({ propertyId: property.id, name: property.name, ...result });
    } catch (err) {
      const message = syncErrorMessage(err);
      await updateSyncStatus(property.id, "error", message);
      results.push({ propertyId: property.id, name: property.name, error: message });
    }
  }

  return NextResponse.json({ success: true, synced: results.length, results });
}
