// app/api/owner/redflags/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getAccount, isFeatureEnabled, notSignedIn } from "@/lib/server-session";
import { addDaysManila, manilaDateString } from "@/lib/manila-time";
import { fmtQty } from "@/lib/inventory";

export async function GET(req: NextRequest) {
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  const ownerId = account.ownerId;

  const today = manilaDateString();
  const flags: { type: string; severity: "warn" | "danger" | "info"; message: string }[] = [];

  // 1. Punctuality
  const { data: staff } = await supabaseAdmin
    .from("User")
    .select("id, name")
    .eq("owner_id", ownerId)
    .eq("role", "housekeeping");

  const { data: logs } = await supabaseAdmin
    .from("HousekeepingLog")
    .select("*")
    .eq("owner_id", ownerId)
    .eq("log_date", today);

  for (const s of staff || []) {
    const log = (logs || []).find((l) => l.user_id === s.id);
    if (log?.is_late) {
      flags.push({
        type: "PUNCTUALITY",
        severity: "warn",
        message: `${s.name} logged in late today`,
      });
    } else if (!log) {
      flags.push({
        type: "PUNCTUALITY",
        severity: "warn",
        message: `${s.name} hasn't logged in yet today`,
      });
    }
  }

  // 2 & 3. Dirty unit with check-in today, and unpaid balance past check-in
  const { data: properties } = await supabaseAdmin
    .from("Property")
    .select("id, name")
    .eq("owner_id", ownerId);
  const propertyIds = (properties || []).map((p) => p.id);

  const { data: bookings } = await supabaseAdmin
    .from("Booking")
    .select("*, Payment(*)")
    .in("propertyId", propertyIds)
    .neq("status", "CANCELLED");

  const { data: cleaningStatuses } = await supabaseAdmin
    .from("UnitCleaningStatus")
    .select("*")
    .in("propertyId", propertyIds);

  for (const b of bookings || []) {
    const checkInDate = b.checkIn?.slice(0, 10);
    const payments: { status: string; amount: number | string | null }[] = b.Payment || [];
    const paid = payments
      .filter((p) => p.status === "PAID" || p.status === "COMPLETED")
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const balance = Number(b.totalFee || 0) - paid;

    if (checkInDate === today) {
      const latestCheckout = bookings!
        .filter(
          (x) =>
            x.propertyId === b.propertyId && x.checkOut?.slice(0, 10) <= today
        )
        .sort((a, c) => (a.checkOut > c.checkOut ? -1 : 1))[0]?.checkOut;
      const status = (cleaningStatuses || []).find(
        (c) => c.propertyId === b.propertyId
      );
      const ready =
        !latestCheckout ||
        (status?.last_cleaned_at &&
          new Date(status.last_cleaned_at) >= new Date(latestCheckout));
      if (!ready) {
        const prop = properties?.find((p) => p.id === b.propertyId);
        flags.push({
          type: "DIRTY_UNIT",
          severity: "danger",
          message: `${prop?.name}: guest checking in today but unit not cleaned`,
        });
      }
    }

    if (checkInDate && checkInDate < today && balance > 0) {
      const prop = properties?.find((p) => p.id === b.propertyId);
      flags.push({
        type: "UNPAID_BALANCE",
        severity: "danger",
        message: `${prop?.name}: ${
          b.guestName
        } checked in ${checkInDate} with ₱${balance.toLocaleString()} unpaid`,
      });
    }
  }

  // 4. Inventory (add-on): low stock, units short before today's check-in,
  // recently missing items and counts waiting for review.
  if (await isFeatureEnabled(ownerId, "inventory")) {
    flags.push(...(await inventoryFlags(ownerId, today, properties ?? [], bookings ?? [])));
  }

  return NextResponse.json({ flags });
}

async function inventoryFlags(
  ownerId: string,
  today: string,
  properties: { id: string; name: string }[],
  bookings: { id: string; propertyId: string; guestName: string; checkIn: string | null }[]
) {
  const out: { type: string; severity: "warn" | "info"; message: string }[] = [];
  const since = `${addDaysManila(today, -7)}T00:00:00+08:00`;
  // One query each, all scoped to the account. A missing table (migration
  // not run) just means no inventory flags.
  const [items, stock, pars, missing, counts] = await Promise.all([
    supabaseAdmin.from("InventoryItem").select("id, name, uom, reorder_level, is_active").eq("owner_id", ownerId),
    supabaseAdmin.from("InventoryStock").select("item_id, location_kind, location_id, qty").eq("owner_id", ownerId),
    supabaseAdmin.from("InventoryPar").select("item_id, property_id, par_qty").eq("owner_id", ownerId),
    supabaseAdmin
      .from("InventoryMovement")
      .select("item_id, qty, from_id, \"bookingId\", \"createdAt\"")
      .eq("owner_id", ownerId)
      .eq("type", "MISSING")
      .gte("createdAt", since)
      .order("createdAt", { ascending: false })
      .limit(50),
    supabaseAdmin
      .from("InventoryCount")
      .select("id, location_kind, location_id, counted_by_name")
      .eq("owner_id", ownerId)
      .eq("status", "SUBMITTED"),
  ]);
  if (items.error || stock.error || pars.error) return out;
  const item = new Map((items.data ?? []).map((i) => [i.id as string, i]));
  const unitName = (id: string) => properties.find((p) => p.id === id)?.name ?? "A unit";

  const storage = new Map<string, number>();
  const inUnit = new Map<string, number>();
  for (const s of stock.data ?? []) {
    if (s.location_kind === "STORAGE") storage.set(s.item_id, (storage.get(s.item_id) ?? 0) + Number(s.qty));
    if (s.location_kind === "UNIT") inUnit.set(`${s.item_id}|${s.location_id}`, Number(s.qty));
  }
  for (const i of items.data ?? []) {
    const left = storage.get(i.id) ?? 0;
    if (i.is_active && i.reorder_level > 0 && left <= i.reorder_level) {
      out.push({
        type: "LOW_STOCK",
        severity: "warn",
        message: `${i.name}: ${fmtQty(left, i.uom)} left in storage (reorder at ${i.reorder_level})`,
      });
    }
  }

  // Manila day of each check-in (a 7 AM check-in is still the previous UTC day).
  const manilaDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const checkingIn = new Set(bookings.filter((b) => b.checkIn && manilaDay(b.checkIn) === today).map((b) => b.propertyId));
  const shortBy = new Map<string, string[]>();
  for (const p of pars.data ?? []) {
    const it = item.get(p.item_id);
    if (!it?.is_active || !checkingIn.has(p.property_id)) continue;
    const gap = p.par_qty - (inUnit.get(`${p.item_id}|${p.property_id}`) ?? 0);
    if (gap > 0) shortBy.set(p.property_id, [...(shortBy.get(p.property_id) ?? []), `${gap} ${it.name}`]);
  }
  for (const [unit, lines] of shortBy) {
    out.push({
      type: "UNIT_SHORT",
      severity: "warn",
      message: `${unitName(unit)} checks in today and is short ${lines.join(", ")}`,
    });
  }

  for (const m of missing.data ?? []) {
    const it = item.get(m.item_id);
    const guest = m.bookingId ? bookings.find((b) => b.id === m.bookingId)?.guestName : null;
    out.push({
      type: "ITEM_MISSING",
      severity: "info",
      message: `${fmtQty(Number(m.qty), it?.uom ?? "pcs")} ${it?.name ?? "item"} missing from ${unitName(m.from_id)}${guest ? ` after ${guest}'s stay` : ""}`,
    });
  }

  for (const c of counts.data ?? []) {
    const where =
      c.location_kind === "UNIT" ? unitName(c.location_id) : c.location_kind === "LAUNDRY" ? "the laundry" : "storage";
    out.push({
      type: "COUNT_TO_REVIEW",
      severity: "info",
      message: `Stock count of ${where}${c.counted_by_name ? ` by ${c.counted_by_name}` : ""} is waiting for your review`,
    });
  }
  return out;
}
