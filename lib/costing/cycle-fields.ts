import type { CalculationTraceStep } from '@/lib/api/hooks/useBOMItems';
import { formatSeconds } from '@/lib/format-seconds';

const CYCLE_FIELDS = ['Cycle Time', 'Total Time'];

export interface CycleFields {
  cycle: CalculationTraceStep;
  phases: CalculationTraceStep[];
  summed: Map<string, CalculationTraceStep[]>;
  others: CalculationTraceStep[];
}

const namedIn = (formula: string | null | undefined): string[] => [
  ...new Set([...(formula ?? '').matchAll(/\{([^}]+)\}/g)].map((m) => m[1] ?? '')),
];

export function cycleFields(
  all: readonly CalculationTraceStep[] | null | undefined,
  opts: { result?: string; first?: readonly string[] } = {},
): CycleFields | null {
  const trace = all?.filter((s) => s.operation == null);
  const results = opts.result ? [opts.result] : CYCLE_FIELDS;
  const cycle = [...(trace ?? [])]
    .reverse()
    .find((s) => s.kind === 'calculated' && results.includes(s.fieldName));
  if (!cycle || !trace) return null;
  const byName = new Map(trace.map((s) => [s.fieldName, s]));
  const names = opts.first ? [...opts.first] : namedIn(cycle.formula);
  const phases = names.flatMap((n) => {
    const s = byName.get(n);
    return s ? [s] : [];
  });
  const taken = new Set([cycle.fieldName, ...phases.map((p) => p.fieldName)]);
  const summed = new Map<string, CalculationTraceStep[]>();
  for (const phase of phases) {
    if (phase.kind !== 'calculated') continue;
    const parts = namedIn(phase.formula).flatMap((n) => {
      const s = byName.get(n);
      return s?.sumOf?.length && !taken.has(n) ? [s] : [];
    });
    if (parts.length === 0) continue;
    summed.set(phase.fieldName, parts);
    for (const p of parts) taken.add(p.fieldName);
  }
  return { cycle, phases, summed, others: trace.filter((s) => !taken.has(s.fieldName)) };
}

export interface OperationCalculation {
  operation: number;
  name: string;
  seconds: number;
  count: number | null;
  factor: number | null;
  steps: CalculationTraceStep[];
  measured: CalculationTraceStep[];
}

const MEASURED_ON_THE_PART = new Set(['features', 'faces', 'cad', 'calculation']);

export function summedOperations(
  trace: readonly CalculationTraceStep[],
  step: CalculationTraceStep,
): OperationCalculation[] {
  return (step.sumOf ?? []).map((o) => {
    const steps = trace
      .filter((s) => s.operation === o.operation)
      .map((s) => {
        const prefix = s.group ? `${s.group} · ` : '';
        const own =
          prefix && s.fieldName.startsWith(prefix)
            ? s.fieldName.slice(prefix.length)
            : s.fieldName;
        return { ...s, fieldName: own, displayLabel: own };
      });
    return {
      operation: o.operation,
      name: o.name,
      seconds: o.seconds,
      count: o.count ?? null,
      factor: o.factor ?? null,
      steps,
      measured: steps.filter(
        (s) =>
          s.kind === 'input' &&
          !s.override &&
          !s.settable &&
          !!s.ref &&
          MEASURED_ON_THE_PART.has(s.ref.kind),
      ),
    };
  });
}

export function runsSetTogether(
  trace: readonly CalculationTraceStep[],
  settable: { calculator: string; field: string },
): number {
  return trace.filter(
    (s) =>
      s.settable?.calculator === settable.calculator &&
      s.settable.field === settable.field,
  ).length;
}

const SECONDS_PER: Record<string, number> = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hours: 3600,
};

export function isTimeUnit(unit: string | null | undefined): boolean {
  return unit != null && unit.trim().toLowerCase() in SECONDS_PER;
}

export function formatFieldWithUnit(
  v: number | string | null | undefined,
  unit: string | null | undefined,
): string {
  const per = unit != null ? SECONDS_PER[unit.trim().toLowerCase()] : undefined;
  if (typeof v === 'number' && per != null) return formatSeconds(v * per);
  return `${formatFieldValue(v)}${unit ? ` ${unit}` : ''}`;
}

export function formatFieldValue(v: number | string | null | undefined): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'string') return v;
  return Math.abs(v) >= 100
    ? String(Math.round(v * 100) / 100)
    : v.toLocaleString('en-US', { maximumSignificantDigits: 3, useGrouping: false });
}
