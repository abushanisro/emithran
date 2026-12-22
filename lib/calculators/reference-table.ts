export interface ReferenceColumn {
  name: string;
  label: string;
  unit?: string | null;
}

export function outputColumn<C extends ReferenceColumn>(
  columns: readonly C[],
): C | undefined {
  return columns[columns.length - 1];
}

export function pickedValue(v: unknown): unknown {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
    return Number(v);
  return v;
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint')
    return v.toString();
  return JSON.stringify(v);
}

const MIN_COLUMN_CHARS = 6;
const MAX_COLUMN_CHARS = 36;

export function columnShares(
  columns: readonly ReferenceColumn[],
  rows: readonly Record<string, unknown>[],
  cell: (row: Record<string, unknown>, column: string) => unknown,
): number[] {
  const chars = columns.map((c) => {
    const header = c.label.length + (c.unit ? c.unit.length + 3 : 0);
    const widest = rows.reduce(
      (max, row) => Math.max(max, cellText(cell(row, c.name)).length),
      header,
    );
    return Math.min(MAX_COLUMN_CHARS, Math.max(MIN_COLUMN_CHARS, widest));
  });
  const total = chars.reduce((a, b) => a + b, 0);
  return chars.map((n) => (100 * n) / total);
}
