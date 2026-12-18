"use client";
// Scopes browser-side queries to the signed-in user's business account.
//
// Every account's data lives in the same tables, so any query for
// Property, Booking or Payment must be filtered to this account's
// properties. Note: this keeps each account's screens to its own data, but
// it is not a security boundary while the browser uses the anon key. That
// needs server-side reads or RLS.
import { supabase } from "@/lib/supabase";
import { getCurrentUser } from "@/lib/session";

// Matches nothing, so `.in(column, ids)` stays valid when an account has no
// properties yet (an empty list would need special-casing everywhere).
const NO_MATCH = "00000000-0000-0000-0000-000000000000";

/** The owner account the signed-in user belongs to. */
export function getAccountId(): string | null {
  const user = getCurrentUser();
  return user ? user.owner_id ?? user.id : null;
}

/** This account's properties, with the requested columns (must include id). */
export async function getAccountProperties<T extends { id: string }>(
  columns = "id, name"
): Promise<T[]> {
  const ownerId = getAccountId();
  if (!ownerId) return [];
  const { data } = await supabase
    .from("Property")
    .select(columns)
    .eq("owner_id", ownerId)
    .order("name");
  return (data ?? []) as unknown as T[];
}

/** Property ids for `.in("propertyId", …)` filters; never empty. */
export function propertyIdFilter(properties: { id: string }[]): string[] {
  return properties.length ? properties.map((p) => p.id) : [NO_MATCH];
}
