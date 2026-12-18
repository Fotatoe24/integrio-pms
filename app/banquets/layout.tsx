import AppShell from "@/components/AppShell";

// Not under /owner: bookers and staff use this add-on too.
export default function BanquetsLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
