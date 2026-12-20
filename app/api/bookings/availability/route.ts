// Live availability for the booking form: is this unit free for this stay,
// and if not, what is. Same rule the bookings API applies when saving.
import { NextRequest, NextResponse } from "next/server";
import { canAccess } from "@/lib/roles";
import { getAccount, notSignedIn } from "@/lib/server-session";
import { checkAvailability, readAvailabilityQuery } from "@/lib/availability";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  if (!canAccess(account.role, "/dashboard/bookings")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const q = readAvailabilityQuery(await req.json().catch(() => ({})));
  if (typeof q === "string") return NextResponse.json({ error: q }, { status: 400 });
  try {
    const result = await checkAvailability(account.ownerId, q);
    if (!result) return NextResponse.json({ error: "Unit not found" }, { status: 404 });
    return NextResponse.json(result);
  } catch (e) {
    console.error("availability check failed", e);
    return NextResponse.json({ error: "Couldn't check availability right now." }, { status: 500 });
  }
}
