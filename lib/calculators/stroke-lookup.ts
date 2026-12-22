import { columnValue } from './lookup-row-match';

export interface StrokeLookupResponse {
  value: number | null;
  row?: unknown;
  resolution?: {
    policy?: string;
    nearestRows?: { columns: Record<string, string | number> }[];
  };
  fromMachineSpec?: boolean;
}

export interface StrokeLookupOutcome {
  value: number;
  matchedRows: Record<string, unknown> | Record<string, unknown>[] | null;
  provenance: string;
}

const cell = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '?';

function rowColumns(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const cols = (row as { columns?: unknown }).columns;
  return cols && typeof cols === 'object'
    ? (cols as Record<string, unknown>)
    : (row as Record<string, unknown>);
}

export function describeStrokeLookup(
  lookup: StrokeLookupResponse | null | undefined,
  ctx: {
    thicknessMm: number;
    tonnage: number;
    complexity: 'simple' | 'complex';
    machineName?: string | null;
  },
): StrokeLookupOutcome | null {
  if (!lookup || typeof lookup.value !== 'number') return null;
  if (lookup.fromMachineSpec) {
    return {
      value: lookup.value,
      matchedRows: null,
      provenance: `"${ctx.machineName ?? 'selected machine'}" own bend cycle time (machine library) — used instead of the stroke-time table`,
    };
  }
  const bracket = (lookup.resolution?.nearestRows ?? []).map((r) => r.columns);
  if (bracket.length > 0) {
    const [lo, hi] = bracket;
    return {
      value: lookup.value,
      matchedRows: bracket,
      provenance: `sm_lookup_manual_stroke — ${cell(columnValue(lo, 'tonnage') ?? ctx.tonnage)}T class, ${ctx.complexity}: ${String(ctx.thicknessMm)}mm interpolated between the ${cell(columnValue(lo, 'thickness_mm'))}mm and ${cell(columnValue(hi, 'thickness_mm'))}mm rows`,
    };
  }
  return {
    value: lookup.value,
    matchedRows: rowColumns(lookup.row),
    provenance: `sm_lookup_manual_stroke — ${String(ctx.thicknessMm)}mm, ${String(ctx.tonnage)}T machine, ${ctx.complexity}`,
  };
}

export function strokeComplexity(
  calculatorComplexity: unknown,
  partComplexity: unknown,
): 'simple' | 'complex' {
  const pick = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
  return (pick(calculatorComplexity) ?? pick(partComplexity) ?? '').toLowerCase() ===
    'complex'
    ? 'complex'
    : 'simple';
}
