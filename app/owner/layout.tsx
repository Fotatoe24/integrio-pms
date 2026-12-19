"use client";

import React from "react";
import { usePathname } from "next/navigation";
import AppShell from "@/components/AppShell";
import { navFor, titleFor } from "@/components/app-nav";
import { OwnerDataProvider, useOwnerData } from "./OwnerDataContext";

function OwnerContent({ children }: { children: React.ReactNode }) {
  const { user, loading, loadError, reloadAll } = useOwnerData();
  const pathname = usePathname() ?? "/owner";
  if (!user) return null;

  return (
    <>
      <h1 className="mb-5 text-2xl font-extrabold tracking-tight sm:text-[28px]">
        {titleFor(pathname, navFor(user.role))}
      </h1>
      {loadError && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/10 px-4 py-3 text-sm text-[var(--danger)]">
          <span>Couldn&apos;t load the latest data: {loadError}</span>
          <button type="button" onClick={() => reloadAll()} className="btn-owner">
            Retry
          </button>
        </div>
      )}
      {loading ? <OwnerSkeleton /> : children}
    </>
  );
}

function OwnerSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-2xl bg-[var(--brand-surface)]" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl bg-[var(--brand-surface)]" />
    </div>
  );
}

export default function OwnerLayout({ children }: { children: React.ReactNode }) {
  return (
    <OwnerDataProvider>
      <AppShell>
        <OwnerContent>{children}</OwnerContent>
      </AppShell>
    </OwnerDataProvider>
  );
}
