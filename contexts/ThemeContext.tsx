"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import { getCurrentUser } from "@/lib/session";

type ThemeMode = "light" | "dark" | "system";

interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: "light" | "dark";
  setTheme: (theme: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function getSystemTheme(): "light" | "dark" {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(resolved: "light" | "dark") {
  const root = document.documentElement;
  if (resolved === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("system");
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");

  // Load saved preference on mount
  useEffect(() => {
    async function loadPreference() {
      const user = getCurrentUser();

      // Try local cache first for instant paint (no flash)
      const cached = localStorage.getItem("integrio_theme") as ThemeMode | null;
      if (cached) {
        setThemeState(cached);
        const resolved = cached === "system" ? getSystemTheme() : cached;
        setResolvedTheme(resolved);
        applyTheme(resolved);
      }

      // Then sync from DB if logged in
      if (user) {
        const data = await fetch("/api/profile")
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        const saved = data?.profile?.themePreference as ThemeMode | null | undefined;

        if (saved && ["light", "dark", "system"].includes(saved)) {
          const pref = saved;
          setThemeState(pref);
          localStorage.setItem("integrio_theme", pref);
          const resolved = pref === "system" ? getSystemTheme() : pref;
          setResolvedTheme(resolved);
          applyTheme(resolved);
        }
      }

    }
    loadPreference();
  }, []);

  // Listen for system theme changes when in "system" mode
  useEffect(() => {
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    function handleChange() {
      const resolved = getSystemTheme();
      setResolvedTheme(resolved);
      applyTheme(resolved);
    }
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, [theme]);

  async function setTheme(newTheme: ThemeMode) {
    setThemeState(newTheme);
    localStorage.setItem("integrio_theme", newTheme);
    const resolved = newTheme === "system" ? getSystemTheme() : newTheme;
    setResolvedTheme(resolved);
    applyTheme(resolved);

    // Persist to DB
    const user = getCurrentUser();
    if (user) {
      await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ themePreference: newTheme }),
      }).catch(() => {});
    }
  }

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
