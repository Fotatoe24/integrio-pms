// Server-only helpers shared by the add-on API routes (/api/pos, /api/banquets,
// /api/inventory).
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { isOwnerRole } from "@/lib/roles";

export const ADDON_MIGRATION = "db/migrations/20261221_pos_and_banquets.sql";

export const PAYMENT_METHOD_VALUES = ["CASH", "GCASH", "MAYA", "BANK", "CARD"] as const;
export type PaymentMethod = (typeof PAYMENT_METHOD_VALUES)[number];

export function isPaymentMethod(v: unknown): v is PaymentMethod {
  return typeof v === "string" && (PAYMENT_METHOD_VALUES as readonly string[]).includes(v);
}

type DbError = { code?: string; message?: string } | null | undefined;

/**
 * 500 with the database message, or 400 asking to run the migration if a
 * table or database function is missing. `migration` names the add-on's
 * migration (default: the POS and Banquets one).
 */
export function dbError(error: DbError, migration: string = ADDON_MIGRATION) {
  const message = error?.message ?? "Database error";
  // A malformed id (not a uuid) can't match anything: treat it as not found.
  if (error?.code === "22P02") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const missingTable =
    error?.code === "42P01" ||
    error?.code === "42883" || // function does not exist
    error?.code === "PGRST202" || // function not in the schema cache
    error?.code === "PGRST205" ||
    /does not exist|could not find the (table|function)/i.test(message);
  if (missingTable) {
    return NextResponse.json(
      { error: `Run ${migration} in the Supabase SQL editor first.` },
      { status: 400 }
    );
  }
  console.error("Add-on database error:", error);
  return NextResponse.json({ error: message }, { status: 500 });
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export function forbidden(message = "Forbidden") {
  return NextResponse.json({ error: message }, { status: 403 });
}

/** A 403 response unless the role is an owner role, otherwise null. */
export function ownersOnly(role: string | null | undefined) {
  return isOwnerRole(role) ? null : forbidden("Only the owner can do this.");
}

/** Trimmed text, cut to `max` characters, or null when empty. */
export function text(v: unknown, max = 500): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/** A non-negative finite amount rounded to centavos, or null. */
export function money(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

/** A real calendar date written as YYYY-MM-DD. */
export function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** A 24-hour time written as HH:MM. */
export function isTime(v: unknown): v is string {
  return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}

/** The account's money receivers, for "received by" pickers. */
export async function receiversFor(ownerId: string): Promise<{ id: string; name: string }[]> {
  const { data } = await supabaseAdmin
    .from("Receiver")
    .select("id, name")
    .eq("owner_id", ownerId)
    .order("name");
  return data ?? [];
}

/** True when no receiver is given, or when it belongs to the account. */
export async function validReceiver(ownerId: string, id: unknown): Promise<boolean> {
  if (id === null || id === undefined || id === "") return true;
  if (typeof id !== "string") return false;
  const { data } = await supabaseAdmin
    .from("Receiver")
    .select("id")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return !!data;
}

/** Start and end of a Manila calendar day, for timestamptz filters. */
export function manilaDayRange(date: string) {
  return { from: `${date}T00:00:00+08:00`, to: `${date}T23:59:59.999+08:00` };
}
