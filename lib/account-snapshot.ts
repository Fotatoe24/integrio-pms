// Server-side reads of an account's core records, shared by the owner and
// auditor dashboards. Always scoped to one owner account.
import { supabaseAdmin } from "@/lib/supabase-server";
import { readAll } from "@/lib/read-all";

export async function accountBookingsAndPayments(ownerId: string) {
  const { data: props, error: pErr } = await supabaseAdmin
    .from("Property")
    .select("id, name")
    .eq("owner_id", ownerId)
    .order("name", { ascending: true });
  if (pErr) throw pErr;
  const propertyIds = (props ?? []).map((p) => p.id);

  if (!propertyIds.length) return { properties: props ?? [], bookings: [], payments: [] };

  // Every row, past the 1000-row page limit. Payments are found through their
  // booking's unit, not a list of booking ids, which would get too long.
  const [bookings, payments] = await Promise.all([
    readAll((a, b) =>
      supabaseAdmin
        .from("Booking")
        .select("*, Property(name), Payment(id, type, amount, status, paidAt)")
        .in("propertyId", propertyIds)
        .order("checkIn", { ascending: false })
        .order("id")
        .range(a, b)
    ),
    readAll((a, b) =>
      supabaseAdmin
        .from("Payment")
        .select("*, Booking!inner(guestName, propertyId, Property(name))")
        .in("Booking.propertyId", propertyIds)
        .order("createdAt", { ascending: false })
        .order("id")
        .range(a, b)
    ),
  ]);

  return { properties: props ?? [], bookings, payments };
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
