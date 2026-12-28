import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";
import { canAccess, homeRouteFor } from "@/lib/roles";

// Reachable without signing in. Everything else needs a valid auth-token.
const PUBLIC_ROUTES = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/signup",
  "/api/forgot-password",
  "/api/reset-password",
  "/api/ical", // per-property feed, protected by its token
  "/api/cron", // protected by CRON_SECRET
  "/api/bot", // called by the external booking bot
  "/api/health", // Parola uptime monitor; returns only {"status":"ok"|"error"}
  "/kiosk", // shared tablet; works by its kiosk cookie and each person's PIN
  "/api/kiosk",
];

function isPublic(pathname: string) {
  return PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(route + "/")
  );
}

function unauthorized(req: NextRequest, status: 401 | 403) {
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: status === 401 ? "Not signed in" : "Forbidden" },
      { status }
    );
  }
  return null;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isPublic(pathname)) {
    return NextResponse.next();
  }

  const token = req.cookies.get("auth-token")?.value;
  const payload = token ? await verifyToken(token) : null;

  if (!payload) {
    const response =
      unauthorized(req, 401) ??
      NextResponse.redirect(new URL("/login", req.url));
    if (token) response.cookies.delete("auth-token");
    return response;
  }

  if (!canAccess(payload.role, pathname)) {
    // Signed in but not allowed here: send them to their own home page.
    return (
      unauthorized(req, 403) ??
      NextResponse.redirect(new URL(homeRouteFor(payload.role), req.url))
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)",
  ],
};
