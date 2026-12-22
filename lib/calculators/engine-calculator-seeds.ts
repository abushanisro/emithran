import type { SourceRef } from './input-source';

export interface EngineCalculatorSeed {
  calculatorId: string;
  inputs: Record<string, number | string>;
  provenance: Record<string, string>;
  evidence: Record<string, string>;
  lookupMatches: Record<string, { table: string; row: Record<string, string | number> }>;
  refs: Record<string, SourceRef>;
}

type TraceStep = {
  kind: string;
  fieldName: string;
  value: unknown;
  source?: string | null;
  evidence?: string | null;
  ref?: SourceRef | null;
  group?: string | null;
  groupField?: string | null;
};

export function calculatorInputSteps(trace: readonly TraceStep[]): TraceStep[] {
  const inputs = trace.filter(
    (st) => st.kind === 'input' && st.value !== null && st.value !== undefined,
  );
  const groups = [
    ...new Set(inputs.map((st) => st.group).filter((g): g is string => !!g)),
  ];
  if (groups.length === 0) return inputs;
  const first = groups[0]!;
  const note =
    groups.length > 1
      ? ` — ${first}, the first of ${groups.length} groups (${groups.join(', ')})`
      : ` — ${first}`;
  return inputs
    .filter((st) => !st.group || st.group === first)
    .map((st) =>
      st.group
        ? {
            ...st,
            fieldName: st.groupField ?? st.fieldName,
            ...(st.source ? { source: `${st.source}${note}` } : {}),
          }
        : st,
    );
}

interface TracedLine {
  calculatorId?: string | null;
  calculationTrace?: TraceStep[] | null;
  lookupMatches?: EngineCalculatorSeed['lookupMatches'] | null;
}

export function buildEngineCalculatorSeeds(
  lines: readonly TracedLine[],
): Record<string, EngineCalculatorSeed> {
  const out: Record<string, EngineCalculatorSeed> = {};
  for (const line of lines) {
    if (!line.calculatorId || !line.calculationTrace?.length || out[line.calculatorId])
      continue;
    const inputs = calculatorInputSteps(line.calculationTrace);
    out[line.calculatorId] = {
      calculatorId: line.calculatorId,
      inputs: Object.fromEntries(
        inputs.map((st) => [st.fieldName, st.value as number | string]),
      ),
      provenance: Object.fromEntries(
        inputs.flatMap((st) => (st.source ? [[st.fieldName, st.source]] : [])),
      ),
      evidence: Object.fromEntries(
        inputs.flatMap((st) => (st.evidence ? [[st.fieldName, st.evidence]] : [])),
      ),
      lookupMatches: line.lookupMatches ?? {},
      refs: Object.fromEntries(
        inputs.flatMap((st) => (st.ref ? [[st.fieldName, st.ref]] : [])),
      ),
    };
  }
  return out;
}
