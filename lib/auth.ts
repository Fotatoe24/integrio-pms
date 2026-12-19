// Server-only auth helpers: password hashing and JWT signing/verification.
// Browser-side session helpers live in lib/session.ts.
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { Role } from "@/lib/roles";

export type { Role } from "@/lib/roles";
export { ROUTE_ROLES } from "@/lib/roles";

// In production a missing JWT_SECRET is an error, never a fallback: with the
// public dev secret anyone could sign their own tokens. Checked on first use
// (not at import) so `next build` doesn't need the secret.
let secret: Uint8Array | null = null;
function jwtSecret(): Uint8Array {
  if (secret) return secret;
  const value = process.env.JWT_SECRET;
  if (!value) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("JWT_SECRET is not set. Refusing to sign or verify sessions.");
    }
    console.warn("JWT_SECRET is not set; using the development secret.");
  }
  secret = new TextEncoder().encode(value || "integrio-dev-secret");
  return secret;
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hashedPassword: string) {
  return bcrypt.compare(password, hashedPassword);
}

export interface TokenPayload {
  id: string;
  email: string;
  username?: string | null;
  name: string;
  role: Role;
  avatarColor?: string;
  mustChangePassword?: boolean;
}

export async function createToken(payload: TokenPayload) {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(jwtSecret());
}

export async function verifyToken(token: string): Promise<TokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, jwtSecret());
    return payload as unknown as TokenPayload;
  } catch {
    return null;
  }
}
