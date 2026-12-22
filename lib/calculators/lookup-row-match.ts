export type MatchedRowKeys =
  Record<string, unknown> | Record<string, unknown>[] | null | undefined;

export const columnKey = (k: string) =>
  k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function columnValue(
  row: Record<string, unknown> | null | undefined,
  key: string,
): unknown {
  if (!row) return undefined;
  return row[key] ?? row[columnKey(key)];
}

const text = (v: unknown): string | null =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : null;

export function isMatchedLookupRow(
  row: Record<string, unknown>,
  matched: MatchedRowKeys,
): boolean {
  if (!matched) return false;
  const rowByKey = new Map(Object.entries(row).map(([k, v]) => [columnKey(k), v]));
  const candidates = Array.isArray(matched) ? matched : [matched];
  return candidates.some((keys) => {
    let compared = 0;
    for (const [key, expected] of Object.entries(keys)) {
      const actual = rowByKey.get(columnKey(key));
      if (actual === undefined) continue;
      compared++;
      const equal =
        typeof expected === 'number' || typeof actual === 'number'
          ? Math.abs(Number(actual) - Number(expected)) < 1e-6
          : text(actual) !== null && text(actual) === text(expected);
      if (!equal) return false;
    }
    return compared > 0;
  });
}
