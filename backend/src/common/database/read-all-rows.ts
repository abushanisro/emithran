export const POSTGREST_MAX_ROWS = 1000;

export interface RowPage<T> {
  data: T[] | null;
  error: { message: string } | null;
  count?: number | null;
}

export async function readAllRows<T>(
  page: (from: number, to: number) => PromiseLike<RowPage<T>>,
  window: { from: number; to: number } = { from: 0, to: Number.MAX_SAFE_INTEGER },
): Promise<{ data: T[]; error: { message: string } | null; count: number | null }> {
  const data: T[] = [];
  let count: number | null = null;
  for (let start = window.from; start <= window.to; start += POSTGREST_MAX_ROWS) {
    const end = Math.min(start + POSTGREST_MAX_ROWS - 1, window.to);
    const res = await page(start, end);
    if (res.error) return { data, error: res.error, count };
    if (count == null) count = res.count ?? null;
    const rows = res.data ?? [];
    data.push(...rows);
    if (rows.length < end - start + 1) break;
  }
  return { data, error: null, count };
}

export async function readAllRowsConcurrent<T>(
  page: (from: number, to: number) => PromiseLike<RowPage<T>>,
  concurrency = 4,
): Promise<{ data: T[]; error: { message: string } | null; count: number | null }> {
  const first = await page(0, POSTGREST_MAX_ROWS - 1);
  if (first.error) return { data: [], error: first.error, count: null };
  const data: T[] = [...(first.data ?? [])];
  const count = first.count ?? null;
  if (data.length < POSTGREST_MAX_ROWS)
    return { data, error: null, count: count ?? data.length };
  if (count == null) {
    const rest = await readAllRows(page, {
      from: POSTGREST_MAX_ROWS,
      to: Number.MAX_SAFE_INTEGER,
    });
    return { data: [...data, ...rest.data], error: rest.error, count: null };
  }
  const starts: number[] = [];
  for (let start = POSTGREST_MAX_ROWS; start < count; start += POSTGREST_MAX_ROWS)
    starts.push(start);
  for (let i = 0; i < starts.length; i += concurrency) {
    const batch = starts.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map((start) =>
        page(start, Math.min(start + POSTGREST_MAX_ROWS - 1, count - 1)),
      ),
    );
    for (const res of results) {
      if (res.error) return { data, error: res.error, count };
      data.push(...(res.data ?? []));
    }
  }
  return { data, error: null, count };
}
