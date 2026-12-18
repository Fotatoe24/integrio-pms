// Payments on banquet events.
// POST { eventId, kind, amount, method?, receiverId?, paidOn?, notes? } → { payment }
// DELETE ?id= → { ok }   (owners only)
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { manilaDateString } from "@/lib/manila-time";
import { notFound, requireFeature } from "@/lib/server-session";
import {
  badRequest,
  dbError,
  isDate,
  isPaymentMethod,
  money,
  ownersOnly,
  text,
  validReceiver,
} from "@/lib/addon-server";

export const dynamic = "force-dynamic";

const KINDS = ["DEPOSIT", "PAYMENT", "REFUND"];

export async function POST(req: NextRequest) {
  const auth = await requireFeature(req, "banquet");
  if (auth.error) return auth.error;
  const { ownerId, userId } = auth.account;
  const body = await req.json().catch(() => ({}));

  if (typeof body.eventId !== "string" || !body.eventId) return badRequest("Missing event.");
  const { data: event, error: eventError } = await supabaseAdmin
    .from("BanquetEvent")
    .select("id")
    .eq("id", body.eventId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (eventError && (eventError as { code?: string }).code !== "22P02") return dbError(eventError);
  if (!event) return notFound("Event not found");

  const kind = body.kind ?? "PAYMENT";
  if (!KINDS.includes(kind)) return badRequest("Kind must be a deposit, payment or refund.");
  const amount = money(body.amount);
  if (!amount || amount <= 0) return badRequest("Amount must be more than 0.");
  if (body.method && !isPaymentMethod(body.method)) return badRequest("Unknown payment method.");
  if (!(await validReceiver(ownerId, body.receiverId))) return badRequest("Unknown receiver.");
  const paidOn = body.paidOn ? body.paidOn : manilaDateString();
  if (!isDate(paidOn)) return badRequest("Paid on must be a date.");

  const { data, error } = await supabaseAdmin
    .from("BanquetPayment")
    .insert({
      event_id: event.id,
      owner_id: ownerId,
      kind,
      amount,
      method: body.method || null,
      receiver_id: body.receiverId || null,
      paid_on: paidOn,
      notes: text(body.notes, 500),
      created_by: userId,
    })
    .select("*")
    .single();
  if (error) return dbError(error);
  return NextResponse.json({ payment: data }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireFeature(req, "banquet");
  if (auth.error) return auth.error;
  const denied = ownersOnly(auth.account.role);
  if (denied) return denied;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return badRequest("Missing payment id.");
  const { data, error } = await supabaseAdmin
    .from("BanquetPayment")
    .delete()
    .eq("id", id)
    .eq("owner_id", auth.account.ownerId)
    .select("id");
  if (error) return dbError(error);
  if (!data?.length) return notFound("Payment not found");
  return NextResponse.json({ ok: true });
}
