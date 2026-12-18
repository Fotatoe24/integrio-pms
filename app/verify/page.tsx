"use client";

import { useEffect, useState } from "react";
import { AUTH_BACKGROUND } from "@/components/auth-styles";

export default function VerifyPage() {
  const [status, setStatus] = useState("Verifying your email…");

  useEffect(() => {
    document.title = "Verify email — Integrio";
    // Supabase redirects here after email verification.
    const hash = window.location.hash;
    if (hash.includes("access_token")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the URL once on mount
      setStatus("Email verified! Taking you to sign in…");
      const t = setTimeout(() => (window.location.href = "/login"), 2000);
      return () => clearTimeout(t);
    }
    setStatus("Email verified! You can now sign in.");
  }, []);

  return (
    <div
      className="flex min-h-screen items-center justify-center px-4 py-10"
      style={{ background: AUTH_BACKGROUND }}
    >
      <div className="w-full max-w-105 rounded-2xl bg-white px-8 py-10 text-center shadow-2xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/blacklogo.png" alt="Integrio" className="mx-auto mb-6 h-auto w-32" />
        <div className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-[color-mix(in_srgb,var(--teal)_15%,transparent)] text-2xl text-[var(--teal)]">
          ✓
        </div>
        <h1 className="mb-6 text-xl font-bold text-[var(--navy)]">{status}</h1>
        <a
          href="/login"
          className="inline-flex w-full items-center justify-center rounded-lg bg-[var(--navy)] py-3 font-semibold text-white transition-colors hover:bg-[var(--navy-hover)]"
        >
          Go to sign in
        </a>
      </div>
    </div>
  );
}
