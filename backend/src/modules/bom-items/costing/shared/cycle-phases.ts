import type { CalculationTraceStep } from '../../dto/cost-breakdown.dto';

export interface CyclePhase {
  name: string;
  seconds: number;
}

const CYCLE_FIELDS = ['Cycle Time', 'Total Time'];
const TO_SECONDS: Record<string, number> = { s: 1, sec: 1, min: 60 };

export function cyclePhasesOf(
  trace: readonly CalculationTraceStep[] | null | undefined,
): CyclePhase[] | null {
  if (!trace?.length) return null;
  const cycle = [...trace]
    .reverse()
    .find((s) => s.kind === 'calculated' && CYCLE_FIELDS.includes(s.fieldName));
  if (!cycle?.formula) return null;
  const byName = new Map(trace.map((s) => [s.fieldName, s]));
  const names = [
    ...new Set([...cycle.formula.matchAll(/\{([^}]+)\}/g)].map((m) => m[1] ?? '')),
  ];
  const phases = names.flatMap((name): CyclePhase[] => {
    const step = byName.get(name);
    const factor = TO_SECONDS[(step?.unit ?? '').trim().toLowerCase()];
    const value = typeof step?.value === 'number' ? step.value : Number(step?.value);
    return step && factor && step.value != null && Number.isFinite(value)
      ? [{ name, seconds: value * factor }]
      : [];
  });
  return phases.length >= 2 ? phases : null;
}
