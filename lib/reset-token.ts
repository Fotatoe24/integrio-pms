// One-time links for setting a password (password reset and staff invites).
// The link carries a random token; the database keeps only its SHA-256, so a
// leaked User row can't be turned into a working link.
import { createHash, randomBytes } from "crypto";

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newResetToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("hex");
  return { token, hash: hashResetToken(token) };
}

/** Base URL for links in emails. */
export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://integrio-pms.vercel.app").replace(/\/+$/, "");
}
