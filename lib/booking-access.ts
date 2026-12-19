// Server-side checks that a booking or payment belongs to the caller's account.
import { supabaseAdmin } from "@/lib/supabase-server";

/** The booking (with its unit's owner) when it belongs to ownerId, else null. */
export async function bookingInAccount(ownerId: string, bookingId: unknown) {
  if (typeof bookingId !== "string" || !bookingId) return null;
  const { data } = await supabaseAdmin
    .from("Booking")
    .select("id, propertyId, guestName, status, Property(owner_id)")
    .eq("id", bookingId)
    .maybeSingle();
  const prop = (data as { Property?: { owner_id?: string } | { owner_id?: string }[] } | null)?.Property;
  const owner = Array.isArray(prop) ? prop[0]?.owner_id : prop?.owner_id;
  return data && owner === ownerId ? data : null;
}

/** The payment when its booking belongs to ownerId, else null. */
export async function paymentInAccount(ownerId: string, paymentId: unknown) {
  if (typeof paymentId !== "string" || !paymentId) return null;
  const { data } = await supabaseAdmin.from("Payment").select("id, bookingId").eq("id", paymentId).maybeSingle();
  if (!data || !(await bookingInAccount(ownerId, data.bookingId))) return null;
  return data;
}
