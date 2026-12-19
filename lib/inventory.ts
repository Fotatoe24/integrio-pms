// Inventory add-on: names, labels and role rules shared by the API routes
// and the pages. Dependency-free (apart from roles) so both sides can import it.
import { isOwnerRole, normalizeRole } from "@/lib/roles";

export const INVENTORY_MIGRATION = "db/migrations/20261222_inventory.sql";

export const ITEM_KINDS = ["CONSUMABLE", "LINEN", "ASSET"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEM_KIND_LABEL: Record<ItemKind, string> = {
  CONSUMABLE: "Consumable",
  LINEN: "Linen",
  ASSET: "Asset",
};
export const ITEM_KIND_TONE: Record<ItemKind, string> = { CONSUMABLE: "blue", LINEN: "violet", ASSET: "gray" };

export const UOMS = ["pcs", "set", "pack", "bottle", "roll", "box"] as const;

export type LocationKind = "STORAGE" | "LAUNDRY" | "UNIT";
export const LOCATION_KINDS: LocationKind[] = ["STORAGE", "LAUNDRY", "UNIT"];

export const MOVEMENT_TYPES = ["RECEIVE", "TRANSFER", "USE", "DAMAGED", "MISSING", "COUNT_ADJUST"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];
export const MOVEMENT_LABEL: Record<MovementType, string> = {
  RECEIVE: "Received",
  TRANSFER: "Transfer",
  USE: "Used",
  DAMAGED: "Damaged",
  MISSING: "Missing",
  COUNT_ADJUST: "Count adjustment",
};
export const MOVEMENT_TONE: Record<MovementType, string> = {
  RECEIVE: "green",
  TRANSFER: "teal",
  USE: "gray",
  DAMAGED: "amber",
  MISSING: "danger",
  COUNT_ADJUST: "violet",
};

/**
 * Where each movement type may come from and go to (null = nowhere).
 * COUNT_ADJUST is made only by applying a stock count, never posted.
 */
export const MOVEMENT_RULES: Record<
  Exclude<MovementType, "COUNT_ADJUST">,
  { from: LocationKind[] | null; to: LocationKind[] | null; reason: boolean; booking: boolean }
> = {
  RECEIVE: { from: null, to: ["STORAGE"], reason: false, booking: false },
  TRANSFER: { from: LOCATION_KINDS, to: LOCATION_KINDS, reason: false, booking: false },
  USE: { from: ["UNIT", "STORAGE"], to: null, reason: false, booking: false },
  DAMAGED: { from: LOCATION_KINDS, to: null, reason: true, booking: true },
  MISSING: { from: ["UNIT"], to: null, reason: true, booking: true },
};

/* ── Who can do what ───────────────────────────────────────────── */

/** Owners and the auditor see costs and inventory value; nobody else does. */
export function canSeeCosts(role: string | null | undefined) {
  return isOwnerRole(role) || normalizeRole(role) === "AUDITOR";
}

/** Movement types a role may post. Auditors only read. */
export function allowedMovements(role: string | null | undefined): MovementType[] {
  if (isOwnerRole(role)) return ["RECEIVE", "TRANSFER", "USE", "DAMAGED", "MISSING"];
  const r = normalizeRole(role);
  if (r === "BOOKER" || r === "STAFF" || r === "HOUSEKEEPING") return ["TRANSFER", "USE", "DAMAGED", "MISSING"];
  return [];
}

/** Stock counts: owners, the auditor and housekeeping count; owners apply. */
export function canCount(role: string | null | undefined) {
  const r = normalizeRole(role);
  return isOwnerRole(role) || r === "AUDITOR" || r === "HOUSEKEEPING";
}

/* ── Formatting ────────────────────────────────────────────────── */

export function fmtQty(qty: number, uom: string) {
  return `${qty.toLocaleString("en-PH")} ${uom}`;
}

/** "Dec 19, 2026, 3:05 PM" in Manila. */
export function fmtManilaTime(iso: string) {
  return new Date(iso).toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Key for a stock location, e.g. "UNIT:p1". */
export function locKey(kind: string, id: string) {
  return `${kind}:${id}`;
}
