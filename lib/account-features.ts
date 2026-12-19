// Account-level features that the platform admin switches on or off per
// account. Adding a feature is one entry here plus its column migration.
// Dependency-free so server routes, proxy code and client components can
// all import it.

export type AccountFeature = "ical" | "commission" | "pos" | "banquet" | "inventory" | "staffing";

export type FeatureColumn =
  | "ical_enabled"
  | "commission_enabled"
  | "pos_enabled"
  | "banquet_enabled"
  | "inventory_enabled"
  | "staffing_enabled";

export const ACCOUNT_FEATURES: Record<
  AccountFeature,
  {
    /** Boolean column on the owner's "User" row. */
    column: FeatureColumn;
    label: string;
    /** Short column heading on /admin/accounts. */
    short: string;
    /** Value used when the column is missing or not a boolean. */
    defaultOn: boolean;
    /** Migration that adds the column, named in "run this first" errors. */
    migration: string;
  }
> = {
  ical: {
    column: "ical_enabled",
    label: "iCal sync",
    short: "iCal",
    defaultOn: true,
    migration: "db/migrations/20261218_platform_admin_and_ical_toggle.sql",
  },
  commission: {
    column: "commission_enabled",
    label: "Commissions",
    short: "Commission",
    defaultOn: false,
    migration: "db/migrations/20261220_commissions.sql",
  },
  pos: {
    column: "pos_enabled",
    label: "Restaurant POS",
    short: "POS",
    defaultOn: false,
    migration: "db/migrations/20261221_pos_and_banquets.sql",
  },
  banquet: {
    column: "banquet_enabled",
    label: "Banquets",
    short: "Banquets",
    defaultOn: false,
    migration: "db/migrations/20261221_pos_and_banquets.sql",
  },
  inventory: {
    column: "inventory_enabled",
    label: "Inventory",
    short: "Inventory",
    defaultOn: false,
    migration: "db/migrations/20261222_inventory.sql",
  },
  staffing: {
    column: "staffing_enabled",
    label: "Staffing",
    short: "Staffing",
    defaultOn: false,
    migration: "db/migrations/20261223_staffing.sql",
  },
};

export const FEATURE_KEYS = Object.keys(ACCOUNT_FEATURES) as AccountFeature[];

/** Its key in GET /api/account/settings, e.g. "inventoryEnabled". */
export type FeatureSettingsKey = `${AccountFeature}Enabled`;
export function settingsKey(f: AccountFeature): FeatureSettingsKey {
  return `${f}Enabled`;
}

/** The /api/admin/accounts PATCH action that sets it, e.g. "set_inventory". */
export function featureAction(f: AccountFeature) {
  return `set_${f}`;
}

/** The feature an admin PATCH action sets, if it is one. */
export function featureForAction(action: unknown): AccountFeature | undefined {
  return FEATURE_KEYS.find((f) => featureAction(f) === action);
}

/** The feature's value on a "User" row, or its default if not set. */
export function featureOn(row: Record<string, unknown> | null | undefined, f: AccountFeature): boolean {
  const value = row?.[ACCOUNT_FEATURES[f].column];
  return typeof value === "boolean" ? value : ACCOUNT_FEATURES[f].defaultOn;
}
