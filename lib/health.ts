import type { SupabaseClient } from "@supabase/supabase-js";

// Used by GET /api/health, which the Parola uptime monitor calls every 5 minutes.
// One small read-only query; the database counts as down if it errors or takes
// longer than the timeout.
export const DB_TIMEOUT_MS = 5000;

export async function databaseIsHealthy(
  db: SupabaseClient,
  timeoutMs = DB_TIMEOUT_MS
): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);
  });

  const query = (async () => {
    const { error } = await db
      .from("Property")
      .select("id")
      .limit(1)
      .abortSignal(controller.signal);
    return !error;
  })().catch(() => false);

  try {
    return await Promise.race([query, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
