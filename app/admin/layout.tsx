"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "@/components/AppShell";
import { requireRole } from "@/lib/session";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    document.title = "Admin — Integrio";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads localStorage once on mount
    setAllowed(!!requireRole(["SUPER_ADMIN"], router));
  }, [router]);

  return <AppShell>{allowed ? children : null}</AppShell>;
}
