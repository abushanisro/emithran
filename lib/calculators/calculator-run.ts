import type { CalculationTraceStep } from '@/lib/api/hooks/useBOMItems';

import {
  buildEngineCalculatorSeeds,
  type EngineCalculatorSeed,
} from './engine-calculator-seeds';

import type { SourceRef } from './input-source';

export interface LookupMatch {
  table: string;
  row: Record<string, string | number>;
}

export interface CalculatorRun {
  trace: CalculationTraceStep[];
  lookupMatches: Record<string, LookupMatch>;
}

export interface LineCalculation {
  calculatorId: string | null;
  calculatorVersion: number | null;
  calculatorRun: CalculatorRun | null;
}

export const NO_CALCULATION: LineCalculation = {
  calculatorId: null,
  calculatorVersion: null,
  calculatorRun: null,
};

export function calculationOfLine(
  line:
    | {
        calculatorId?: string | null;
        calculatorVersion?: number | null;
        calculationTrace?: readonly CalculationTraceStep[] | null;
        lookupMatches?: Record<string, LookupMatch> | null;
      }
    | null
    | undefined,
): LineCalculation | null {
  if (!line?.calculationTrace?.length) return null;
  return {
    calculatorId: line.calculatorId ?? null,
    calculatorVersion: line.calculatorId ? (line.calculatorVersion ?? null) : null,
    calculatorRun: {
      trace: [...line.calculationTrace],
      lookupMatches: line.lookupMatches ?? {},
    },
  };
}

function calculatorFormulas(run: CalculatorRun): Map<string, string> {
  const out = new Map<string, string>();
  for (const step of run.trace) {
    const formula = step.formula;
    if (
      step.kind !== 'calculated' ||
      typeof formula !== 'string' ||
      !formula.includes('{')
    )
      continue;
    out.set(
      step.groupField ?? step.fieldName.split(' · ').pop() ?? step.fieldName,
      formula,
    );
  }
  return out;
}

export function calculatorChangedSince(
  saved: LineCalculation | null | undefined,
  live: LineCalculation | null | undefined,
): boolean {
  if (
    !saved?.calculatorRun ||
    !live?.calculatorRun ||
    !saved.calculatorId ||
    saved.calculatorId !== live.calculatorId
  )
    return false;
  const was = calculatorFormulas(saved.calculatorRun);
  const now = calculatorFormulas(live.calculatorRun);
  if (was.size === 0 || now.size === 0) return false;
  for (const field of new Set([...was.keys(), ...now.keys()])) {
    if (was.get(field) !== now.get(field)) return true;
  }
  return false;
}

export function calculationOfRecord(
  record: Partial<LineCalculation> | null | undefined,
): LineCalculation | null {
  if (!record?.calculatorRun?.trace.length) return null;
  return {
    calculatorId: record.calculatorId ?? null,
    calculatorVersion: record.calculatorVersion ?? null,
    calculatorRun: record.calculatorRun,
  };
}

export function tracedLineOf(calculation: LineCalculation | null | undefined): {
  calculatorId: string | null;
  calculationTrace: CalculationTraceStep[];
  lookupMatches: Record<string, LookupMatch>;
} | null {
  if (!calculation?.calculatorRun) return null;
  return {
    calculatorId: calculation.calculatorId,
    calculationTrace: calculation.calculatorRun.trace,
    lookupMatches: calculation.calculatorRun.lookupMatches,
  };
}

export function seedOfCalculation(
  calculation: LineCalculation | null | undefined,
): EngineCalculatorSeed | undefined {
  const line = tracedLineOf(calculation);
  return line?.calculatorId
    ? buildEngineCalculatorSeeds([line])[line.calculatorId]
    : undefined;
}

interface RunField {
  fieldName: string;
  displayLabel?: string | null;
  fieldType: string;
  unit?: string | null;
  defaultValue?: string | null;
  displayOrder?: number | null;
}

export function runOfCalculator(args: {
  fields: readonly RunField[];
  inputs: Readonly<Record<string, unknown>>;
  results: Readonly<Record<string, unknown>> | null;
  provenance: Readonly<Record<string, string>>;
  evidence?: Readonly<Record<string, string>>;
  refs?: Readonly<Record<string, SourceRef | null>>;
  lookupMatches?: Readonly<Record<string, LookupMatch>>;
}): CalculatorRun {
  const valueOf = (v: unknown): number | string | null =>
    typeof v === 'number'
      ? Number.isFinite(v)
        ? v
        : null
      : typeof v === 'string' && v.trim() !== ''
        ? Number.isFinite(Number(v))
          ? Number(v)
          : v
        : null;
  const ordered = [...args.fields].sort(
    (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0),
  );
  const trace = ordered.map((f): CalculationTraceStep => {
    const base = {
      fieldName: f.fieldName,
      displayLabel: f.displayLabel ?? f.fieldName,
      unit: f.unit ?? null,
    };
    if (f.fieldType === 'calculated') {
      return {
        ...base,
        kind: 'calculated',
        value: valueOf(args.results?.[f.fieldName]),
        ...(f.defaultValue ? { formula: f.defaultValue } : {}),
      };
    }
    const source = args.provenance[f.fieldName];
    const evidence = args.evidence?.[f.fieldName];
    const ref = args.refs?.[f.fieldName];
    return {
      ...base,
      kind: 'input',
      value: valueOf(args.inputs[f.fieldName]),
      ...(source ? { source } : {}),
      ...(evidence ? { evidence } : {}),
      ...(ref ? { ref } : {}),
    };
  });
  const inputNames = new Set(
    trace.filter((s) => s.kind === 'input').map((s) => s.fieldName),
  );
  const lookupMatches = Object.fromEntries(
    Object.entries(args.lookupMatches ?? {}).filter(([field]) => inputNames.has(field)),
  );
  return { trace, lookupMatches };
}
