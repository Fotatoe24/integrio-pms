// Supabase clients that are only created when first used, not when a file
// is imported. A build (or a Vercel preview) without Supabase settings then
// still succeeds, and a missing setting gives a clear error at runtime.
import type { SupabaseClient } from "@supabase/supabase-js";

export function lazyClient(make: () => SupabaseClient): SupabaseClient {
  let client: SupabaseClient | null = null;
  return new Proxy({} as SupabaseClient, {
    get(_target, prop) {
      client ??= make();
      const value = Reflect.get(client, prop, client);
      return typeof value === "function" ? value.bind(client) : value;
    },
  });
}

export function requireEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is not set. Add it to .env.local, or to this environment's variables in Vercel.`);
  }
  return value;
}
