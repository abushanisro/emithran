export type SourceRef = { kind: string } & Record<string, unknown>;

export interface CalculationTraceStep {
  fieldName: string;
  displayLabel: string;
  kind: 'input' | 'calculated';
  value: number | string | null;
  unit?: string | null;
  source?: string;
  formula?: string;
  stepType?: 'physics' | 'lookup';
  evidence?: string;
  ref?: SourceRef;
  group?: string;
  groupField?: string;
}

export interface ProcessLineCost {
  calculationTrace?: CalculationTraceStep[];
  lookupMatches?: Record<string, { table: string; row: Record<string, string | number> }>;
  calculatorId?: string;
  calculatorVersion?: number;
}
