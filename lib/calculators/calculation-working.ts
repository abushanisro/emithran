import type { CalculationTraceStep } from '@/lib/api/hooks/useBOMItems';

export interface WorkingStep {
  fieldName: string;
  unit: string | null;
  formula: string | null;
  withValues: string | null;
  value: number | string | null;
}

export interface GroupWorking {
  label: string;
  steps: WorkingStep[];
  result: WorkingStep | null;
}

export interface LineWorking {
  groups: GroupWorking[];
  total: WorkingStep | null;
}

const RESULT_FIELDS = ['Cycle Time', 'Total Time'];
const FIELD_REF = /\{([^}]+)\}/g;

const baseName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim();

export function workingNumber(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return Math.abs(v) >= 100
    ? String(Math.round(v * 100) / 100)
    : v.toLocaleString('en-US', { maximumSignificantDigits: 5, useGrouping: false });
}

const readable = (expression: string) =>
  expression
    .replace(/^\s*=\s*/, '')
    .replace(/\s*\*\s*/g, ' × ')
    .replace(/ - /g, ' − ')
    .replace(/\bpi\b/gi, 'π');

export function workingOf(
  trace: readonly CalculationTraceStep[] | null | undefined,
  result?: string,
): WorkingStep[] {
  if (!trace?.length) return [];
  const byName = new Map<string, CalculationTraceStep>();
  for (const s of trace) byName.set(s.fieldName, s);
  for (const s of trace)
    if (!byName.has(baseName(s.fieldName))) byName.set(baseName(s.fieldName), s);
  const find = (name: string) => byName.get(name) ?? byName.get(baseName(name));

  const target = result
    ? find(result)
    : [...trace]
        .reverse()
        .find(
          (s) => s.kind === 'calculated' && RESULT_FIELDS.includes(baseName(s.fieldName)),
        );
  if (target?.kind !== 'calculated') return [];

  const valueText = (name: string): string | null => {
    const v = find(name)?.value;
    if (typeof v === 'number') return workingNumber(v);
    return typeof v === 'string' && v.trim() !== '' ? v : null;
  };
  const steps: WorkingStep[] = [];
  const seen = new Set<string>();
  const visit = (step: CalculationTraceStep) => {
    if (seen.has(step.fieldName)) return;
    seen.add(step.fieldName);
    const formula = step.formula ?? '';
    const names = [...formula.matchAll(FIELD_REF)].map((m) => m[1] ?? '');
    for (const name of names) {
      const dependency = find(name);
      if (dependency?.kind === 'calculated') visit(dependency);
    }
    steps.push({
      fieldName: step.fieldName,
      unit: step.unit ?? null,
      formula: formula
        ? readable(formula.replace(FIELD_REF, (_, name: string) => name))
        : null,
      withValues: names.some((name) => valueText(name) !== null)
        ? readable(
            formula.replace(FIELD_REF, (_, name: string) => valueText(name) ?? name),
          )
        : null,
      value: step.value,
    });
  };
  visit(target);
  return steps;
}

export function lineWorkingOf(
  trace: readonly CalculationTraceStep[] | null | undefined,
): LineWorking | null {
  const labels = [...new Set((trace ?? []).flatMap((s) => (s.group ? [s.group] : [])))];
  if (!trace || labels.length < 2) return null;
  const groups = labels.map((label): GroupWorking => {
    const steps = workingOf(
      trace
        .filter((s) => s.group === label)
        .map((s) => ({ ...s, fieldName: s.groupField ?? s.fieldName })),
    );
    return { label, steps, result: steps.at(-1) ?? null };
  });
  const lastGrouped = trace.reduce((last, s, i) => (s.group ? i : last), -1);
  const total = trace.slice(lastGrouped + 1).find((s) => s.kind === 'calculated');
  const results = groups.map((g) => g.result?.value);
  const sum = results.every((v): v is number => typeof v === 'number')
    ? results.reduce((a, b) => a + b, 0)
    : null;
  const isSum =
    sum !== null &&
    typeof total?.value === 'number' &&
    Math.abs(sum - total.value) <= Math.max(Math.abs(total.value) * 0.005, 1e-4);
  return {
    groups,
    total: total
      ? {
          fieldName: total.fieldName,
          unit: total.unit ?? null,
          formula: total.formula ?? null,
          withValues: isSum ? (results as number[]).map(workingNumber).join(' + ') : null,
          value: total.value,
        }
      : null,
  };
}

interface CalculatorFieldLike {
  fieldName: string;
  displayLabel?: string | null;
  fieldType: string;
  unit?: string | null;
  defaultValue?: string | null;
}

const numberOr = (v: unknown): number | string | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || v.trim() === '') return null;
  return Number.isFinite(Number(v)) ? Number(v) : v;
};

export function traceOfCalculator(
  fields: readonly CalculatorFieldLike[],
  inputs: Readonly<Record<string, unknown>>,
  results: Readonly<Record<string, unknown>> | null | undefined,
): CalculationTraceStep[] {
  return fields.map((f): CalculationTraceStep => {
    const base = {
      fieldName: f.fieldName,
      displayLabel: f.displayLabel ?? f.fieldName,
      unit: f.unit ?? null,
    };
    if (f.fieldType !== 'calculated')
      return {
        ...base,
        kind: 'input',
        value: numberOr(inputs[f.fieldName]) ?? numberOr(f.defaultValue),
      };
    const raw = results?.[f.fieldName];
    const result =
      raw && typeof raw === 'object'
        ? 'error' in raw
          ? null
          : (raw as { value?: unknown }).value
        : raw;
    return {
      ...base,
      kind: 'calculated',
      value: numberOr(result),
      ...(f.defaultValue ? { formula: f.defaultValue } : {}),
    };
  });
}

export function formulaNumbers(
  trace: readonly CalculationTraceStep[],
): Record<string, string> {
  return Object.fromEntries(
    trace.flatMap((s) => {
      const numbers =
        s.kind === 'calculated' ? workingOf(trace, s.fieldName).at(-1)?.withValues : null;
      return numbers ? [[s.fieldName, numbers]] : [];
    }),
  );
}
