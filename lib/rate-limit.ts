// Counts attempts per key over a window, for sign-in and password routes.
// Stored in "AuthAttempt" so every server instance sees the same counts;
// falls back to memory (per instance) until that table exists.
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";

const memory = new Map<string, number[]>();

function memoryCount(key: string, since: number) {
  const list = (memory.get(key) ?? []).filter((t) => t > since);
  memory.set(key, list);
  return list.length;
}

/** The caller's IP as Vercel reports it. */
export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] || req.headers.get("x-real-ip") || "unknown").trim().slice(0, 64);
}

/** How many attempts `key` has made in the last `windowMs`. */
export async function attempts(key: string, windowMs: number): Promise<number> {
  const since = Date.now() - windowMs;
  const { count, error } = await supabaseAdmin
    .from("AuthAttempt")
    .select("id", { count: "exact", head: true })
    .eq("key", key)
    .gte("createdAt", new Date(since).toISOString());
  if (error) return memoryCount(key, since);
  return count ?? 0;
}

/** Record one attempt for each key. */
export async function recordAttempt(...keys: string[]): Promise<void> {
  const now = Date.now();
  const { error } = await supabaseAdmin.from("AuthAttempt").insert(keys.map((key) => ({ key })));
  if (error) {
    for (const key of keys) memory.set(key, [...(memory.get(key) ?? []), now]);
    return;
  }
  // Now and then, drop rows older than a day.
  if (Math.random() < 0.02) {
    await supabaseAdmin.from("AuthAttempt").delete().lt("createdAt", new Date(now - 86_400_000).toISOString());
  }
}

/** Clear a key (after a successful sign-in). */
export async function clearAttempts(key: string): Promise<void> {
  memory.delete(key);
  await supabaseAdmin.from("AuthAttempt").delete().eq("key", key).then(() => undefined, () => undefined);
}

/** True when any key is at or over its limit. */
export async function overLimit(rules: { key: string; max: number; windowMs: number }[]): Promise<boolean> {
  const counts = await Promise.all(rules.map((r) => attempts(r.key, r.windowMs)));
  return counts.some((c, i) => c >= rules[i].max);
}
