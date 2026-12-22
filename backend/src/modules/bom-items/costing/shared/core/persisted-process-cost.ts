export const PERSISTED_PROCESS_COST_COLUMNS =
  'total_cost_per_part, setup_cost_per_part, total_cycle_cost_per_part, ' +
  'machine_rate, labor_rate, setup_manning, setup_time, batch_size, heads, ' +
  'cycle_time, parts_per_cycle, scrap';

type PersistedCostSource = 'stored' | 'derived_legacy_fallback';

export interface PersistedProcessCostRow {
  total_cost_per_part?: number | string | null;
  setup_cost_per_part?: number | string | null;
  total_cycle_cost_per_part?: number | string | null;
  machine_rate?: number | string | null;
  labor_rate?: number | string | null;
  setup_manning?: number | string | null;
  setup_time?: number | string | null;
  batch_size?: number | string | null;
  heads?: number | string | null;
  cycle_time?: number | string | null;
  parts_per_cycle?: number | string | null;
  scrap?: number | string | null;
}

interface ResolvedProcessCost {
  totalCostPerPart: number;
  setupCostPerPart: number;
  cycleCostPerPart: number;
  source: PersistedCostSource;
}

const num = (v: number | string | null | undefined): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

const isStored = (v: number | string | null | undefined): boolean =>
  v !== null &&
  v !== undefined &&
  Number.isFinite(typeof v === 'number' ? v : parseFloat(String(v)));

export function resolvePersistedProcessCost(
  row: PersistedProcessCostRow,
): ResolvedProcessCost {
  if (isStored(row.total_cost_per_part)) {
    return {
      totalCostPerPart: num(row.total_cost_per_part),
      setupCostPerPart: num(row.setup_cost_per_part),
      cycleCostPerPart: num(row.total_cycle_cost_per_part),
      source: 'stored',
    };
  }

  const mr = num(row.machine_rate);
  const lr = num(row.labor_rate);
  const sm = num(row.setup_manning);
  const st = num(row.setup_time);
  const bs = num(row.batch_size) || 1;
  const hd = num(row.heads);
  const ct = num(row.cycle_time);
  const ppc = num(row.parts_per_cycle) || 1;
  const sc = num(row.scrap);

  const setupRaw = bs > 0 ? ((st / 60) * (mr + lr * sm)) / bs : 0;
  const cycleRaw = ppc > 0 ? ((ct / 3600) * (mr + lr * hd)) / ppc : 0;
  const scrapFactor = 1 + sc / 100;

  return {
    setupCostPerPart: setupRaw * scrapFactor,
    cycleCostPerPart: cycleRaw * scrapFactor,
    totalCostPerPart: (setupRaw + cycleRaw) * scrapFactor,
    source: 'derived_legacy_fallback',
  };
}

export function sumPersistedProcessCost(rows: readonly PersistedProcessCostRow[]): {
  total: number;
  storedCount: number;
  fallbackCount: number;
} {
  let total = 0,
    storedCount = 0,
    fallbackCount = 0;
  for (const row of rows) {
    const r = resolvePersistedProcessCost(row);
    total += r.totalCostPerPart;
    if (r.source === 'stored') storedCount++;
    else fallbackCount++;
  }
  return { total, storedCount, fallbackCount };
}

export const COST_ENGINE_CONTRACT_VERSION = 'emithran-cost-1';

export const PROCESS_COST_MONEY_COLUMNS = [
  'direct_rate',
  'indirect_rate',
  'fringe_rate',
  'machine_rate',
  'labor_rate',
  'machine_value',
  'labour_value',
  'overhead_value',
  'total_cost',
  'total_cost_per_part',
  'setup_cost_per_part',
  'total_cycle_cost_per_part',
  'total_cost_before_scrap',
  'scrap_adjustment',
  'total_batch_cost',
  'line_hourly_rate',
  'line_labour_rate',
  'machine_cost_per_part',
  'labor_cost_per_part',
  'other_cost_per_part',
] as const;

export function processCostRowInUsd<T extends { currency?: string | null }>(
  row: T,
  toUsd: (amount: number, currency: string) => number,
): T {
  const currency = row.currency?.trim().toUpperCase();
  if (!currency || currency === 'USD') return row;
  const rate = toUsd(1, currency);
  const out: Record<string, unknown> = { ...row, currency: 'USD' };
  for (const col of PROCESS_COST_MONEY_COLUMNS) {
    const v = (row as Record<string, unknown>)[col];
    if (v == null || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) out[col] = n * rate;
  }
  return out as T;
}

export async function processCostRowsInUsd<T extends { currency?: string | null }>(
  rows: T[],
  snapshotOf: (
    organizationId: string | null,
  ) => Promise<{ toUsd: (amount: number, currency: string) => number }>,
): Promise<T[]> {
  const isUsd = (r: T) => !r.currency || r.currency.trim().toUpperCase() === 'USD';
  if (rows.every(isUsd)) return rows;
  const snapshots = new Map<
    string | null,
    Promise<{ toUsd: (amount: number, currency: string) => number }>
  >();
  return Promise.all(
    rows.map(async (r) => {
      if (isUsd(r)) return r;
      const id = (r as { organization_id?: unknown }).organization_id;
      const org = typeof id === 'string' && id !== '' ? id : null;
      if (!snapshots.has(org)) snapshots.set(org, snapshotOf(org));
      const rates = await snapshots.get(org)!;
      return processCostRowInUsd(r, rates.toUsd);
    }),
  );
}
