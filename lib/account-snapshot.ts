// Server-side reads of an account's core records, shared by the owner and
// auditor dashboards. Always scoped to one owner account.
import { supabaseAdmin } from "@/lib/supabase-server";

export async function accountBookingsAndPayments(ownerId: string) {
  const { data: props, error: pErr } = await supabaseAdmin
    .from("Property")
    .select("id, name")
    .eq("owner_id", ownerId)
    .order("name", { ascending: true });
  if (pErr) throw pErr;
  const propertyIds = (props ?? []).map((p) => p.id);

  const { data: bookings, error: bErr } = propertyIds.length
    ? await supabaseAdmin
        .from("Booking")
        .select("*, Property(name), Payment(id, type, amount, status, paidAt)")
        .in("propertyId", propertyIds)
        .order("checkIn", { ascending: false })
    : { data: [], error: null };
  if (bErr) throw bErr;
  const bookingIds = (bookings ?? []).map((b: { id: string }) => b.id);

  const { data: payments, error: payErr } = bookingIds.length
    ? await supabaseAdmin
        .from("Payment")
        .select("*, Booking(guestName, propertyId, Property(name))")
        .in("bookingId", bookingIds)
        .order("createdAt", { ascending: false })
    : { data: [], error: null };
  if (payErr) throw payErr;

  return { properties: props ?? [], bookings: bookings ?? [], payments: payments ?? [] };
}

export async function accountExpenseNotes(ownerId: string) {
  const { data, error } = await supabaseAdmin
    .from("ExpenseNote")
    .select("*")
    .eq("owner_id", ownerId)
    .order("createdAt", { ascending: false });
  if (error) throw error;
  return data ?? [];
}
