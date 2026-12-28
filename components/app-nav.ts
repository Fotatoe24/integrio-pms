// Sidebar navigation for every role, in one place. AppShell shows the
// section for the signed-in role and hides links the role can't open.
import {
  Banknote,
  BookOpenText,
  CalendarClock,
  CalendarCheck,
  CalendarRange,
  Timer,
  Boxes,
  Building2,
  CalendarDays,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Flag,
  HandCoins,
  House,
  LayoutGrid,
  ListChecks,
  NotebookTabs,
  PackageCheck,
  PartyPopper,
  Puzzle,
  Receipt,
  RefreshCw,
  ScrollText,
  SlidersHorizontal,
  UserRound,
  Users,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { normalizeRole } from "@/lib/roles";
import type { AccountFeature } from "@/lib/account-features";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Only shown when this account feature is switched on. */
  feature?: AccountFeature;
  /** Shows the red-flag count badge. */
  flags?: boolean;
}

export interface NavSection {
  title?: string;
  /** Shown on a collapsible section's header. */
  icon?: LucideIcon;
  /**
   * A dropdown in the sidebar: closed unless it holds the current page or
   * the user opened it (remembered per browser).
   */
  collapsible?: boolean;
  items: NavItem[];
}

// Staffing for team members: their own shifts and the published team schedule.
const TEAM_SCHEDULE: NavItem[] = [
  { href: "/staff/me", label: "My schedule", icon: CalendarCheck, feature: "staffing" },
  { href: "/staff/clock", label: "Time clock", icon: Timer, feature: "staffing" },
  { href: "/staff/schedule", label: "Team schedule", icon: CalendarRange, feature: "staffing" },
];

const OWNER_NAV: NavSection[] = [
  {
    items: [
      { href: "/owner", label: "Overview", icon: LayoutGrid },
      { href: "/owner/redflags", label: "Red flags", icon: Flag, flags: true },
    ],
  },
  {
    title: "Bookings",
    icon: NotebookTabs,
    collapsible: true,
    items: [
      { href: "/dashboard/bookings", label: "Bookings", icon: NotebookTabs },
      { href: "/dashboard/calendar", label: "Calendar", icon: CalendarDays },
      { href: "/dashboard/guests", label: "Guests", icon: Users },
    ],
  },
  {
    title: "Income",
    icon: Banknote,
    collapsible: true,
    items: [
      { href: "/owner/payments", label: "Payments", icon: CreditCard },
      { href: "/dashboard/financials", label: "Financials", icon: ScrollText },
      { href: "/dashboard/reports", label: "Reports", icon: ChartColumn },
    ],
  },
  {
    title: "Expenses",
    icon: Wallet,
    collapsible: true,
    items: [
      { href: "/owner/expenses", label: "Expenses", icon: Wallet },
      { href: "/owner/expense-requests", label: "Expense requests", icon: HandCoins },
      { href: "/owner/bills", label: "Bills", icon: Receipt },
    ],
  },
  {
    title: "Add-ons",
    icon: Puzzle,
    collapsible: true,
    items: [
      { href: "/pos", label: "Restaurant POS", icon: UtensilsCrossed, feature: "pos" },
      { href: "/pos/menu", label: "Menu", icon: BookOpenText, feature: "pos" },
      { href: "/banquets", label: "Banquets", icon: PartyPopper, feature: "banquet" },
      { href: "/inventory", label: "Inventory", icon: Boxes, feature: "inventory" },
      { href: "/inventory/items", label: "Stock items", icon: PackageCheck, feature: "inventory" },
    ],
  },
  {
    title: "Staff",
    icon: CalendarClock,
    collapsible: true,
    items: [
      { href: "/staff/schedule", label: "Schedule", icon: CalendarRange, feature: "staffing" },
      { href: "/staff/clock", label: "Time clock", icon: Timer, feature: "staffing" },
      { href: "/staff/settings", label: "Staff setup", icon: SlidersHorizontal, feature: "staffing" },
    ],
  },
  {
    title: "Setup",
    icon: SlidersHorizontal,
    collapsible: true,
    items: [
      { href: "/dashboard/properties", label: "Units", icon: House },
      { href: "/dashboard/ical", label: "iCal sync", icon: RefreshCw, feature: "ical" },
      { href: "/owner/checklist", label: "Checklist", icon: ClipboardCheck },
      { href: "/owner/employees", label: "Team", icon: Users },
      { href: "/owner/receivers", label: "Receivers", icon: UserRound },
    ],
  },
];

const STAFF_NAV: NavSection[] = [
  {
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutGrid },
      { href: "/dashboard/bookings", label: "Bookings", icon: NotebookTabs },
      { href: "/dashboard/calendar", label: "Calendar", icon: CalendarDays },
      { href: "/dashboard/guests", label: "Guests", icon: Users },
      { href: "/dashboard/properties", label: "Units", icon: House },
      { href: "/dashboard/ical", label: "iCal sync", icon: RefreshCw, feature: "ical" },
    ],
  },
  {
    title: "Add-ons",
    items: [
      { href: "/pos", label: "Restaurant POS", icon: UtensilsCrossed, feature: "pos" },
      { href: "/banquets", label: "Banquets", icon: PartyPopper, feature: "banquet" },
      { href: "/inventory", label: "Inventory", icon: Boxes, feature: "inventory" },
    ],
  },
  { title: "Staff", items: TEAM_SCHEDULE },
];

const HOUSEKEEPING_NAV: NavSection[] = [
  {
    items: [
      { href: "/housekeeping", label: "Today's work", icon: ListChecks },
      { href: "/dashboard/calendar", label: "Calendar", icon: CalendarDays },
      { href: "/inventory/count", label: "Stock count", icon: ClipboardList, feature: "inventory" },
      ...TEAM_SCHEDULE,
    ],
  },
];

const AUDITOR_NAV: NavSection[] = [
  {
    items: [
      { href: "/auditor", label: "Audit", icon: ScrollText },
      { href: "/inventory", label: "Inventory", icon: Boxes, feature: "inventory" },
      { href: "/inventory/count", label: "Stock count", icon: ClipboardList, feature: "inventory" },
      ...TEAM_SCHEDULE,
    ],
  },
];

const ADMIN_NAV: NavSection[] = [
  {
    items: [
      { href: "/admin", label: "Overview", icon: LayoutGrid },
      { href: "/admin/accounts", label: "Accounts", icon: Building2 },
      { href: "/admin/users", label: "Users", icon: Users },
    ],
  },
];

export function navFor(role: string | null | undefined): NavSection[] {
  switch (normalizeRole(role)) {
    case "SUPER_ADMIN":
      return ADMIN_NAV;
    case "OWNER_ADMIN":
    case "CO_OWNER":
    case "ADMIN":
      return OWNER_NAV;
    case "HOUSEKEEPING":
      return HOUSEKEEPING_NAV;
    case "AUDITOR":
      return AUDITOR_NAV;
    case "BOOKER":
    case "STAFF":
      return STAFF_NAV;
    default:
      return [];
  }
}

const EXTRA_TITLES: Record<string, string> = {
  "/settings": "Settings",
  "/profile": "Profile",
  "/owner/bookings": "Bookings",
  "/owner/calendar": "Calendar",
};

export function isActive(pathname: string, href: string) {
  // Section home pages only match exactly; everything else matches its subtree.
  if (["/owner", "/dashboard", "/admin"].includes(href)) return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}

/** Title for the current page: the matching nav item, or a known extra. */
export function titleFor(pathname: string, sections: NavSection[]): string {
  const items = sections.flatMap((s) => s.items);
  const match = items
    .filter((i) => isActive(pathname, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return match?.label ?? EXTRA_TITLES[pathname] ?? "Integrio";
}
