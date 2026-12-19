import AppShell from "@/components/AppShell";

// Not under /owner: bookers, staff, the auditor and housekeeping use this add-on too.
export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
