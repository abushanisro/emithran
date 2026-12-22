type EconomicsSource =
  | 'shop_override'
  | 'imported'
  | 'benchmark'
  | 'generic_fallback'
  | 'no_rate'
  | 'lhr_shop_avg'
  | 'lhr_benchmark';
type EconomicsConfidence = 'high' | 'medium' | 'low';

interface ResolvedRate {
  value: number | null;
  source: EconomicsSource;
  confidence: EconomicsConfidence;
  reason: string | null;
}

interface MachineEconomics {
  directOverheadRate: ResolvedRate;
  indirectOverheadRate: ResolvedRate;
  laborRateUsdHr: ResolvedRate;
}

export interface MachineEconomicsRow {
  direct_overhead_rate: number | string | null | undefined;
  direct_overhead_source: string | null | undefined;
  indirect_overhead_rate: number | string | null | undefined;
  indirect_overhead_source: string | null | undefined;
  usd_lhr_total: number | string | null | undefined;
  labor_rate_source: string | null | undefined;
  benchmark_direct_overhead_rate_usd_hr: number | string | null | undefined;
  benchmark_indirect_overhead_rate_usd_hr: number | string | null | undefined;
  benchmark_labor_rate_usd_hr: number | string | null | undefined;
}

function num(v: number | string | null | undefined): number | null {
  if (v == null) return null;
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
}

function isRealSource(
  s: string | null | undefined,
): s is 'shop_override' | 'imported' | 'lhr_shop_avg' | 'lhr_benchmark' {
  return (
    s === 'shop_override' ||
    s === 'imported' ||
    s === 'lhr_shop_avg' ||
    s === 'lhr_benchmark'
  );
}

function resolveOneRate(
  realValue: number | null,
  realSource: string | null | undefined,
  benchmarkValue: number | null,
  fieldLabel: string,
): ResolvedRate {
  if (realValue != null) {
    const source = isRealSource(realSource) ? realSource : 'imported';
    return { value: realValue, source, confidence: 'high', reason: null };
  }
  if (benchmarkValue != null) {
    return {
      value: benchmarkValue,
      source: 'benchmark',
      confidence: 'medium',
      reason: `${fieldLabel} from industry benchmark data (machine_library) — verify against this shop's actual cost`,
    };
  }
  return {
    value: null,
    source: 'no_rate',
    confidence: 'low',
    reason: `No ${fieldLabel.toLowerCase()} on file — no real value or benchmark data exists`,
  };
}

export function resolveMachineEconomics(row: MachineEconomicsRow): MachineEconomics {
  return {
    directOverheadRate: resolveOneRate(
      num(row.direct_overhead_rate),
      row.direct_overhead_source,
      num(row.benchmark_direct_overhead_rate_usd_hr),
      'Direct overhead rate',
    ),
    indirectOverheadRate: resolveOneRate(
      num(row.indirect_overhead_rate),
      row.indirect_overhead_source,
      num(row.benchmark_indirect_overhead_rate_usd_hr),
      'Indirect overhead rate',
    ),
    laborRateUsdHr: resolveOneRate(
      num(row.usd_lhr_total),
      row.labor_rate_source,
      num(row.benchmark_labor_rate_usd_hr),
      'Labor rate',
    ),
  };
}
