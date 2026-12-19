// Read-only data for the /dashboard pages, scoped to the caller's account.
// GET /api/dashboard/<query>, where <query> is a name in lib/dashboard-queries.ts.
import { NextRequest, NextResponse } from "next/server";
import { canAccess } from "@/lib/roles";
import { getAccount, notFound, notSignedIn } from "@/lib/server-session";
import { isDashboardQuery, runDashboardQuery } from "@/lib/dashboard-queries";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ query: string }> }
) {
  const { query } = await params;
  const account = await getAccount(req);
  if (!account) return notSignedIn();
  if (!isDashboardQuery(query)) return notFound("Unknown query");

  // Same role rules as the page the data belongs to.
  if (!canAccess(account.role, `/dashboard/${query}`)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    return NextResponse.json(await runDashboardQuery(query, account.ownerId, account.role));
  } catch (err) {
    const message = err instanceof Error ? err.message : (err as { message?: string })?.message;
    return NextResponse.json({ error: message ?? "Could not load data" }, { status: 500 });
  }
}
