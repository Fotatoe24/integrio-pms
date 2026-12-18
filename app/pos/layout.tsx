import AppShell from "@/components/AppShell";

// Not under /owner: bookers and staff use this add-on too.
export default function PosLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
