import type { CalculationTraceStep } from '@/lib/api/hooks/useBOMItems';
import { columnValue } from '@/lib/calculators/lookup-row-match';
import { withOutputColumnLast } from '@/lib/processCatalog/reference-table-columns';

export type SourceRef =
  | { kind: 'variable'; domain: string; name: string }
  | {
      kind: 'lookup';
      domain: string;
      table: string;
      column: string;
      row: Record<string, string | number> | null;
    }
  | {
      kind: 'machine';
      machineId: string;
      machineName: string;
      machineClass?: string;
      location?: string | null;
      column: string;
    }
  | { kind: 'material'; materialId: string; materialName: string; column: string }
  | { kind: 'cad'; evidence: string }
  | {
      kind: 'features';
      label: string;
      features: { featureId: string; occurrenceIndex?: number }[];
    }
  | { kind: 'faces'; label: string; faceIds: number[] }
  | {
      kind: 'calculation';
      name: string;
      evidence: string | null;
      steps: CalculationTraceStep[];
    }
  | {
      kind: 'smTable';
      table: string;
      column: string;
      row: Record<string, string | number> | null;
    }
  | {
      kind: 'calculatorField';
      calculator: string;
      field: string;
      defaults: CalculatorFieldDefault[];
    }
  | { kind: 'costingInput'; field: CostingInputField };

export type CostingInputField =
  'batchSize' | 'annualVolume' | 'productionLifeYears' | 'location';

export interface CalculatorFieldDefault {
  field: string;
  value: number | string | null;
  unit: string | null;
  source: string | null;
}

export type SheetMetalLibraryTable =
  | 'turret_machines'
  | 'waterjet_machines'
  | 'deslag_allowance'
  | 'stroke_rate_factor'
  | 'press_brake_machines';
export const isSheetMetalLibraryTable = (
  table: string,
): table is SheetMetalLibraryTable =>
  table === 'turret_machines' ||
  table === 'waterjet_machines' ||
  table === 'deslag_allowance' ||
  table === 'stroke_rate_factor' ||
  table === 'press_brake_machines';

export interface SourcePanel {
  tableName: string;
  column_definitions: { name: string; label: string; unit?: string }[];
  rows: Record<string, unknown>[];
  matchedRowKeys: Record<string, unknown> | null;
  note?: string;
}

export function opensTable(ref: SourceRef | undefined): boolean {
  return !!ref && ref.kind !== 'cad' && ref.kind !== 'features' && ref.kind !== 'faces';
}

export function showsFeatures(
  ref: SourceRef | undefined,
): ref is Extract<SourceRef, { kind: 'features' | 'faces' }> {
  return ref?.kind === 'features' || ref?.kind === 'faces';
}

export function evidenceOfRef(ref: SourceRef | undefined): string | undefined {
  if (ref?.kind === 'cad') return ref.evidence;
  if (ref?.kind === 'calculation') return ref.evidence ?? undefined;
  return undefined;
}

const labelOf = (name: string) => name;
const close = (a: unknown, b: unknown) => {
  const x = Number(a),
    y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y)
    ? Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x))
    : String(a) === String(b);
};

function valueColumnLast(columns: readonly string[], column: string) {
  const names = columns.includes(column)
    ? [...columns.filter((c) => c !== column), column]
    : [...columns];
  return names.map((name) => ({ name, label: labelOf(name) }));
}

export function lookupPanel(
  ref: Extract<SourceRef, { kind: 'lookup' }>,
  table: { key: string; columns: string[]; rows: Record<string, unknown>[] },
  value: unknown,
): SourcePanel {
  const base = {
    tableName: table.key.replace(/^lookupTables_Component_/, ''),
    column_definitions: valueColumnLast(table.columns, ref.column),
    rows: table.rows,
  };
  if (ref.row) return { ...base, matchedRowKeys: ref.row };
  const holding = table.rows.filter((r) => close(columnValue(r, ref.column), value));
  const [only] = holding;
  if (holding.length === 1 && only) {
    return {
      ...base,
      matchedRowKeys: { [ref.column]: columnValue(only, ref.column) },
      note: `The row whose ${ref.column} is the value in use.`,
    };
  }
  return {
    ...base,
    matchedRowKeys: null,
    note:
      holding.length > 1
        ? `${holding.length} rows have the value in use: the engine did not record which one it read.`
        : 'No row holds the value in use (it was changed here).',
  };
}

export function variablePanel(
  ref: Extract<SourceRef, { kind: 'variable' }>,
  variables: {
    key: string;
    category?: string | null;
    value: unknown;
    unitType?: string | null;
    notes?: string | null;
  }[],
): SourcePanel {
  return {
    tableName: `Variables (${ref.domain.replace(/_/g, ' ')})`,
    column_definitions: [
      { name: 'key', label: 'Variable' },
      { name: 'unit_type', label: 'Unit' },
      { name: 'notes', label: 'Notes' },
      { name: 'value', label: 'Value' },
    ],
    rows: variables
      .filter((v) => v.category == null || v.category === 'variable')
      .map((v) => ({
        key: v.key,
        unit_type: v.unitType ?? null,
        notes: v.notes ?? null,
        value: v.value,
      })),
    matchedRowKeys: { key: ref.name },
  };
}

export function smTablePanel(
  ref: Extract<SourceRef, { kind: 'smTable' }>,
  table: {
    tableName: string;
    columnDefinitions?: { name: string; label: string; unit?: string }[];
    rows?: Record<string, unknown>[];
  },
  value: unknown,
): SourcePanel {
  const rows = (table.rows ?? []).map((r) =>
    r && typeof r.rowData === 'object' && r.rowData !== null
      ? (r.rowData as Record<string, unknown>)
      : r,
  );
  const columns = table.columnDefinitions ?? [];
  const base = {
    tableName: table.tableName,
    column_definitions: withOutputColumnLast(columns, ref.column),
    rows,
  };
  if (ref.row) return { ...base, matchedRowKeys: ref.row };
  const holding = rows.filter((r) => close(columnValue(r, ref.column), value));
  const [only] = holding;
  if (holding.length === 1 && only) {
    return {
      ...base,
      matchedRowKeys: { [ref.column]: columnValue(only, ref.column) },
      note: `The row whose ${ref.column} is the value in use.`,
    };
  }
  return {
    ...base,
    matchedRowKeys: null,
    note:
      holding.length > 1
        ? `${holding.length} rows have the value in use: the engine did not record which one it read.`
        : 'No row holds the value in use (it was changed here).',
  };
}

export function recordPanel(table: {
  tableName: string;
  columnDefinitions: SourcePanel['column_definitions'];
  rows: Record<string, unknown>[];
  matchedRowKeys: Record<string, unknown>;
}): SourcePanel {
  return {
    tableName: table.tableName,
    column_definitions: table.columnDefinitions,
    rows: table.rows,
    matchedRowKeys: table.matchedRowKeys,
  };
}

export const NOT_YET_SOURCED = 'not yet sourced';

export function calculatorFieldPanel(
  ref: Extract<SourceRef, { kind: 'calculatorField' }>,
): SourcePanel {
  const listed = ref.defaults.some((d) => d.field === ref.field);
  return {
    tableName: `${ref.calculator}: input defaults`,
    column_definitions: [
      { name: 'field', label: 'Field' },
      { name: 'unit', label: 'Unit' },
      { name: 'source', label: 'Source' },
      { name: 'value', label: 'Default' },
    ],
    rows: ref.defaults.map((d) => ({
      field: d.field,
      unit: d.unit ?? null,
      source: d.source ?? NOT_YET_SOURCED,
      value: d.value,
    })),
    matchedRowKeys: listed ? { field: ref.field } : null,
    note: listed
      ? `${ref.field} takes the calculator's own value.`
      : `${ref.field} is not among the calculator's defaults.`,
  };
}

export interface ResolvedCostingInputsLike {
  batchSize: number;
  location: string | null;
  annualVolume: number | null;
  productionLifeYears: number;
  provenance?: Partial<Record<CostingInputField, string>>;
}

const COSTING_INPUT_FROM: Record<string, string> = {
  request: 'Chosen for this costing',
  scenario_override: "The part's scenario",
  item_column: 'Set on the part',
  derived: "Worked out from the part's annual volume",
  default: 'The default',
  absent: 'Not on file',
};

const COSTING_INPUT_LABEL: Record<CostingInputField, string> = {
  batchSize: 'Batch size',
  annualVolume: 'Annual volume',
  productionLifeYears: 'Production life (years)',
  location: 'Location',
};

export function costingInputPanel(
  ref: Extract<SourceRef, { kind: 'costingInput' }>,
  resolved: ResolvedCostingInputsLike | null | undefined,
  value: unknown,
): SourcePanel {
  const fields = Object.keys(COSTING_INPUT_LABEL) as CostingInputField[];
  const rows = resolved
    ? fields.map((f) => {
        const from = resolved.provenance?.[f];
        return {
          input: COSTING_INPUT_LABEL[f],
          source: from ? (COSTING_INPUT_FROM[from] ?? from) : '—',
          value: resolved[f] ?? null,
        };
      })
    : [{ input: COSTING_INPUT_LABEL[ref.field], source: '—', value: value ?? null }];
  return {
    tableName: "The part's costing inputs",
    column_definitions: [
      { name: 'input', label: 'Input' },
      { name: 'source', label: 'From' },
      { name: 'value', label: 'Value' },
    ],
    rows,
    matchedRowKeys: { input: COSTING_INPUT_LABEL[ref.field] },
    note: 'Every line of the part is costed at these inputs; change them on the part (Batch size, Location) to recost.',
  };
}

export function calculationPanel(
  ref: Extract<SourceRef, { kind: 'calculation' }>,
): SourcePanel {
  const rows = ref.steps.map((s) => ({
    field: s.displayLabel || s.fieldName,
    source: s.kind === 'calculated' ? (s.formula ?? 'calculated') : (s.source ?? '—'),
    unit: s.unit ?? null,
    value: s.value,
  }));
  const result = [...ref.steps].reverse().find((s) => s.kind === 'calculated');
  return {
    tableName: ref.name,
    column_definitions: [
      { name: 'field', label: 'Step' },
      { name: 'source', label: 'From' },
      { name: 'unit', label: 'Unit' },
      { name: 'value', label: 'Value' },
    ],
    rows,
    matchedRowKeys: result ? { field: result.displayLabel || result.fieldName } : null,
    ...(ref.evidence
      ? {
          note: 'The faces its CAD measurement was taken on are highlighted on the model.',
        }
      : {}),
  };
}
