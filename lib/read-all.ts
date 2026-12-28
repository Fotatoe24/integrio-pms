// Server-only: read every row of a query. Supabase (PostgREST) returns at
// most 1000 rows per request, so a plain select silently stops at 1000.

export const PAGE_ROWS = 1000;

type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/**
 * Calls page(from, to) for 1000 rows at a time until a short page comes back,
 * and returns them all. Throws on a Supabase error. The query must be ordered
 * on something unique (add .order("id") last) so pages don't overlap or skip.
 */
export async function readAll<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE_ROWS) return out;
  }
}
