import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { databaseIsHealthy } from "@/lib/health";

// Health check for the Parola uptime monitor. Public on purpose (listed in
// proxy.ts), so it returns nothing but {"status":"ok"} or {"status":"error"}:
// no error messages, versions or data.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  let healthy = false;
  try {
    healthy = await databaseIsHealthy(supabaseAdmin);
  } catch {
    healthy = false; // e.g. missing env vars
  }

  return healthy
    ? NextResponse.json({ status: "ok" }, { status: 200, headers })
    : NextResponse.json({ status: "error" }, { status: 503, headers });
}
