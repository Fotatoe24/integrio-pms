// Server-only auth helpers: password hashing and JWT signing/verification.
// Browser-side session helpers live in lib/session.ts.
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { Role } from "@/lib/roles";

export type { Role } from "@/lib/roles";
export { ROUTE_ROLES } from "@/lib/roles";

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || "integrio-dev-secret"
);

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
    .sign(JWT_SECRET);
}

export async function verifyToken(token: string): Promise<TokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    return payload as unknown as TokenPayload;
  } catch {
    return null;
  }
}
