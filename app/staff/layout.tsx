import AppShell from "@/components/AppShell";

// Not under /owner: schedules, the time clock and requests are for the whole team.
export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
