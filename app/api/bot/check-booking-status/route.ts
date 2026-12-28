import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin as supabase } from "@/lib/supabase-server";
import { botAuthError, botOwnerId, likeEscape } from "@/lib/bot-auth";

function taglishSummary(
  status: string,
  unitLabel: string,
  checkInLabel: string
) {
  switch (status) {
    case "PENDING":
      return `Hi! Sa ngayon ay PENDING pa po ang booking niyo sa Unit ${unitLabel} (${checkInLabel}). Ire-review po ito ng aming staff at ma-cconfirm na po kapag na-verify na ang payment. Salamat sa paghihintay! 🙏`;
    case "CONFIRMED":
      return `Magandang balita! Confirmed na po ang booking niyo sa Unit ${unitLabel} (${checkInLabel}). See you po! 🎉`;
    case "CANCELLED":
      return `Ang booking niyo po sa Unit ${unitLabel} ay na-cancel. Kung may tanong po kayo, message lang po kami. 🙏`;
    case "CHECKED_OUT":
      return `Tapos na po ang stay niyo sa Unit ${unitLabel}. Salamat po sa pagpili sa Evangelina's Staycation! 💛`;
    default:
      return `Hindi po namin ma-verify ang status ng booking niyo ngayon. Paki-message na lang po kami directly. 🙏`;
  }
}

export async function POST(req: NextRequest) {
  const denied = botAuthError(req);
  if (denied) return denied;
  const owner = botOwnerId();
  if (owner.error) return owner.error;
  // Only bookings on the bot account's units.
  const { data: ownProps } = await supabase.from("Property").select("id").eq("owner_id", owner.ownerId);
  const ownIds = (ownProps ?? []).map((p) => p.id);

  let body: { bookingId?: string; unitNumber?: string; guestPhone?: string } | null;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { bookingId, unitNumber, guestPhone } = body || {};

  let bookingRow: {
    id: string;
    status: string;
    checkIn: string;
    checkOut: string;
    stayType: string | null;
    totalFee: number | null;
    Property?: { name?: string | null } | { name?: string | null }[] | null;
  } | null = null;

  if (bookingId) {
    const { data, error } = await supabase
      .from("Booking")
      .select(
        "id, status, checkIn, checkOut, guestName, contactNo, stayType, totalFee, propertyId, Property(id, name)"
      )
      .eq("id", bookingId)
      .in("propertyId", ownIds.length ? ownIds : ["-"])
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    bookingRow = data;
  } else if (unitNumber && guestPhone) {
    const { data: props } = await supabase
      .from("Property")
      .select("id, name")
      .eq("owner_id", owner.ownerId)
      .ilike("name", `%${likeEscape(String(unitNumber))}%`);

    const propIds = (props || []).map((p) => p.id);

    if (propIds.length > 0) {
      const { data, error } = await supabase
        .from("Booking")
        .select(
          "id, status, checkIn, checkOut, guestName, contactNo, stayType, totalFee, propertyId, Property(id, name)"
        )
        .in("propertyId", propIds)
        .eq("contactNo", guestPhone)
        .order("createdAt", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      bookingRow = data;
    }
  } else {
    return NextResponse.json(
      { error: "Provide either bookingId, or unitNumber + guestPhone" },
      { status: 400 }
    );
  }

  if (!bookingRow) {
    return NextResponse.json({
      found: false,
      summary:
        "Hindi po namin makita ang booking niyo. Paki-check po ulit ang details o message niyo na lang po kami. 🙏",
    });
  }

  const unit = Array.isArray(bookingRow.Property) ? bookingRow.Property[0] : bookingRow.Property;
  const unitLabel = unit?.name ?? unitNumber ?? "";
  const checkInLabel = new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
  }).format(new Date(bookingRow.checkIn));

  return NextResponse.json({
    found: true,
    booking: {
      id: bookingRow.id,
      status: bookingRow.status,
      unit: unitLabel,
      checkIn: bookingRow.checkIn,
      checkOut: bookingRow.checkOut,
      stayType: bookingRow.stayType,
      totalFee: bookingRow.totalFee,
    },
    summary: taglishSummary(bookingRow.status, unitLabel, checkInLabel),
  });
}
