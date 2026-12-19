// Shared checks for the /api/bot/* routes (called by ManyChat, not a signed-in user).
//
// ManyChat must send:   Authorization: Bearer <BOT_SERVICE_KEY>
// The bot books for one account: BOT_OWNER_ID.
// Both env vars are required; without them every bot call is refused.
import { createHash, timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";

export function secretsMatch(a: string, b: string) {
  // Hash first so lengths match and timingSafeEqual can't throw or leak length.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** null when the call carries the right key, otherwise the response to send. */
export function botAuthError(req: NextRequest): NextResponse | null {
  const key = process.env.BOT_SERVICE_KEY;
  if (!key || key.length < 16) {
    console.error("BOT_SERVICE_KEY is not set (or too short); refusing bot calls.");
    return NextResponse.json({ error: "Bot access isn't configured." }, { status: 503 });
  }
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match || !secretsMatch(match[1], key)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

/**
 * The account the bot works for. BOT_OWNER_ID wins; an ownerId in the body
 * is only accepted when it matches it.
 */
export function botOwnerId(bodyOwnerId?: unknown): { ownerId: string; error?: never } | { ownerId?: never; error: NextResponse } {
  const ownerId = process.env.BOT_OWNER_ID;
  if (!ownerId) {
    console.error("BOT_OWNER_ID is not set; refusing bot calls.");
    return { error: NextResponse.json({ error: "Bot account isn't configured." }, { status: 503 }) };
  }
  if (bodyOwnerId != null && bodyOwnerId !== "" && String(bodyOwnerId) !== ownerId) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { ownerId };
}

/** Escape % _ and \ for a PostgREST ilike pattern. */
export function likeEscape(s: string) {
  return s.replace(/[\\%_]/g, (c: string) => `\\${c}`);
}
