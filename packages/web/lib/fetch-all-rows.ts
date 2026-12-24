// PostgREST returns at most `max_rows` rows per request (1000 on hosted
// Supabase and in supabase/config.toml) and says nothing when it cuts a result
// short. A run with 30 questions across 5 providers easily has 2,000 citation
// rows, so any query that can pass 1000 rows must page.
//
// `page` builds a fresh query for one page. It must order by a unique column
// (normally `id`) so pages neither overlap nor skip rows.

export const PAGE_SIZE = 1000;
const MAX_PAGES = 200;

type PageResult<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PageResult<T>,
  pageSize = PAGE_SIZE,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const from = i * pageSize;
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { data: rows, error };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) return { data: rows, error: null };
  }
  return {
    data: rows,
    error: { message: `more than ${MAX_PAGES * pageSize} rows; refusing to load the rest` },
  };
}
