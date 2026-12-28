import type { Metadata } from "next";

export const metadata: Metadata = { title: "Kiosk — Integrio" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
