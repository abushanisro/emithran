'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Loader2, Calculator as CalculatorIcon, Play } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ListSkeleton } from '@/components/ui/loading-skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Mark } from '@/components/ui/status-mark';
import type { CalculatorField } from '@/lib/api/calculators';
import { calculatorsApi } from '@/lib/api/calculators';
import {
  PROCESS_DIALOG_CALCULATOR_QUERY,
  useCalculators,
  useCalculator,
  useExecuteCalculator,
} from '@/lib/api/hooks/useCalculators';
import { useMHRPickerRows, useMHRRecord } from '@/lib/api/hooks/useMHR';
import { useProcessCalculatorMappings } from '@/lib/api/hooks/useProcessCalculatorMappings';
import { useCalculateProcessCost } from '@/lib/api/hooks/useProcessCosts';
import {
  machineListRateUsd,
  resolveMhrUsdRate,
  type MachineListRow,
} from '@/lib/api/mhr';
import {
  formulaNumbers,
  lineWorkingOf,
  traceOfCalculator,
  workingOf,
} from '@/lib/calculators/calculation-working';
import {
  calculationOfRecord,
  NO_CALCULATION,
  runOfCalculator,
  type LineCalculation,
} from '@/lib/calculators/calculator-run';
import type { EngineCalculatorSeed } from '@/lib/calculators/engine-calculator-seeds';
import {
  calculationPanel,
  calculatorFieldPanel,
  costingInputPanel,
  isSheetMetalLibraryTable,
  lookupPanel,
  opensTable,
  recordPanel,
  smTablePanel,
  variablePanel,
  type ResolvedCostingInputsLike,
  type SourcePanel,
  type SourceRef,
} from '@/lib/calculators/input-source';
import { columnValue, isMatchedLookupRow } from '@/lib/calculators/lookup-row-match';
import { engineLineForEdit } from '@/lib/calculators/engine-line-for-edit';
import {
  CLEARED_PROVENANCE,
  isCleared,
  isEntry,
  machineFieldsOf,
  runsOnLiveTool,
} from '@/lib/calculators/machine-inputs';
import {
  describeStrokeLookup,
  strokeComplexity as strokeComplexityOf,
} from '@/lib/calculators/stroke-lookup';
import { formatFieldValue } from '@/lib/costing/cycle-fields';
import {
  formatCycleMin,
  formatStoredCycleSec,
  storableCycleSec,
} from '@/lib/costing/format-cycle';
import { longestBendLineMm } from '@/lib/features/bend-line-length';
import { useDebounce } from '@/lib/hooks/useDebounce';
import {
  calculatorSwitch,
  type CalculatorIdentity,
} from '@/lib/processCatalog/calculator-switch';
import {
  effectiveProcessGroupOf,
  buildHrRatesIndex,
  optionsKeepingSelection,
  matchesProcessAndCategory,
  calculatorMappingsForMachineClass,
  unambiguousMapping,
  identityMappings,
  type MachineRowForSelection,
} from '@/lib/processCatalog/hr-rates-process-selection';
import {
  findDuplicateOperation,
  keepsSavedOperation,
  resolveLineIdentity,
} from '@/lib/processCatalog/line-identity';
import {
  effectiveOperation,
  operationChoices,
  resolveSavedOperation,
  type LiveOperationOption,
} from '@/lib/processCatalog/live-operation-options';
import { withOutputColumnLast } from '@/lib/processCatalog/reference-table-columns';
import { mhrCategoryOf } from '@/lib/utils/mhrCategoryOf';

import { LineGroupsWorking, WorkingSteps } from './CalculationWorking';
import { CalculatorInputField, type TonnageCheck } from './CalculatorInputField';
import { CycleTimeInput } from './CycleTimeInput';
import { ManualRateField, isOwnRate } from './ManualRateField';
import { ReferenceTable } from './ReferenceTable';

const DESLAG_ALLOWANCE_FIELD = 'Deburr Time Per mm';
const TURRET_MACHINE_FIELDS: ReadonlySet<string> = new Set([
  'Punch Rate (hits/min)',
  'Tool Change Time (s)',
  'Nibble Speed (mm/min)',
]);
const STROKE_RATE_FACTOR_FIELD = 'Stroke Rate Factor';
const TURRET_FIELD_COLUMN: Readonly<Record<string, string>> = {
  'Punch Rate (hits/min)': 'punch_rate_cycles_min',
  'Tool Change Time (s)': 'tool_change_time_s',
  'Nibble Speed (mm/min)': 'nibble_speed_mm_per_min',
};
const isTurretReferenceField = (fieldName: string, machineClass: string | undefined) =>
  machineClass === 'turret_punch' &&
  (TURRET_MACHINE_FIELDS.has(fieldName) || fieldName === STROKE_RATE_FACTOR_FIELD);
const WATERJET_PIERCE_DELAY_FIELD = 'Pierce Delay Per Start';
const isWaterjetReferenceField = (fieldName: string, machineClass: string | undefined) =>
  machineClass === 'waterjet' && fieldName === WATERJET_PIERCE_DELAY_FIELD;

function fetchSheetMetalTable(
  api: typeof import('@/lib/api/processes').processesApi,
  table: string,
) {
  if (!isSheetMetalLibraryTable(table)) return api.getSmLookupTableByName(table);
  switch (table) {
    case 'turret_machines':
      return api.getTurretMachinesTable();
    case 'waterjet_machines':
      return api.getWaterjetMachinesTable();
    case 'deslag_allowance':
      return api.getDeslagAllowanceTable();
    case 'stroke_rate_factor':
      return api.getStrokeRateFactorTable();
    case 'press_brake_machines':
      return api.getPressBrakeMachinesTable();
  }
}

function tonnageCheckOf(
  results: Record<string, any> | null | undefined,
  inputs: Record<string, any>,
): TonnageCheck | null {
  const required = Number(results?.['Recommended Force']);
  if (!(required > 0)) return null;
  return {
    required,
    theoretical: Number(results?.['Theoretical Force']),
    selected: Number(inputs['Selected Tonnage']),
  };
}

const SELECT_FIELD_OPTIONS: Record<string, string[]> = {
  Complexity: ['Simple', 'Intermediate', 'Complex'],
  'Machine Automation': ['Manual', 'Semi-Auto', 'Auto'],
};

const SM_LOOKUP_DATA_SOURCE = 'sheet_metal_lookup';
const MACHINING_LOOKUP_DATA_SOURCE = 'machining_lookup';

function normaliseLaserMaterial(grade: string): string {
  const g = grade.toUpperCase();
  if (/ALUMIN|AL\s*\d{4}|AA\s*\d{4}|6061|6063|5052|5754|7075|2024/.test(g))
    return 'Aluminium';
  if (/STAINLESS|SS\s*3\d{2}|SS\s*4\d{2}|AISI\s*3\d{2}|17-4|SS304|SS316/.test(g))
    return 'Stainless Steel';
  if (/BRASS|CUZ|CW/.test(g)) return 'Brass';
  return 'Carbon Steel';
}

const INSPECTION_FEATURE_BY_FIELD: Record<string, string> = {
  'Visual Pass Base': 'visual_base',
  'Hole Check Time': 'hole',
  'Bend Check Time': 'bend',
  'Thread Gauge Time': 'thread',
  'Thickness Check Time': 'thickness',
  'Dimension Check Time': 'dimension',
};

function resolveAdHocLookupTableKey(
  fieldName: string,
  machineClass: string | undefined,
): string | null {
  if (fieldName === 'Cutting Speed' || fieldName === 'Piercing Time Per Start') {
    return machineClass === 'waterjet' ? 'sm_lookup_waterjet_cut' : 'sm_lookup_laser_cut';
  }
  if (fieldName === 'Insertion Cycle Time') {
    return 'sm_lookup_pem_hardware';
  }
  if (
    machineClass === 'roll_forming' &&
    (fieldName === 'Line Speed' || fieldName === 'Setup Time')
  ) {
    return 'sm_lookup_roll_forming';
  }
  if (fieldName in INSPECTION_FEATURE_BY_FIELD) {
    return 'inspection_operation_defaults';
  }
  if (fieldName === 'Rate Per M2' || fieldName === 'Min Lot Charge') {
    return 'surface_treatment_rates';
  }
  return null;
}

function computeAdHocMatchedRow(
  tableName: string,
  fieldName: string,
  rows: any[],
  currentValue: unknown,
  location: string,
): Record<string, any> | null {
  const num = Number(currentValue);
  if (tableName === 'inspection_operation_defaults') {
    const feature = INSPECTION_FEATURE_BY_FIELD[fieldName];
    if (!feature || !Number.isFinite(num)) return null;
    return (
      rows.find(
        (r) =>
          r.feature === feature &&
          Math.abs(Number(columnValue(r, 'cycle_time_sec')) - num) < 1e-6,
      ) ?? null
    );
  }
  if (tableName === 'surface_treatment_rates') {
    if (!Number.isFinite(num)) return rows.find((r) => r.location === location) ?? null;
    return (
      rows.find(
        (r) =>
          r.location === location &&
          (Math.abs(Number(r.ratePerM2Usd) - num) < 1e-6 ||
            Math.abs(Number(r.minLotChargeUsd) - num) < 1e-6),
      ) ?? null
    );
  }
  if (tableName === 'sm_lookup_pem_hardware') {
    // block), no single row produced it, so this correctly falls through to
    if (!Number.isFinite(num)) return null;
    return (
      rows.find(
        (r) => Math.abs(Number(columnValue(r, 'insertion_cycle_sec')) - num) < 1e-6,
      ) ?? null
    );
  }
  if (tableName === 'sm_lookup_roll_forming') {
    const col = fieldName === 'Setup Time' ? 'setup_time_min' : 'line_speed_m_min';
    if (!Number.isFinite(num)) return null;
    return rows.find((r) => Math.abs(Number(columnValue(r, col)) - num) < 1e-6) ?? null;
  }
  return null;
}

function extractRowColumns(row: any): Record<string, any> | null {
  if (!row) return null;
  if (row.columns && typeof row.columns === 'object') return row.columns;
  return typeof row === 'object' ? row : null;
}

function parseTonnageFromMachineName(machineName: string | undefined): number | null {
  if (!machineName) return null;
  const kn = /(\d+(?:\.\d+)?)\s*k\s*n\b/i.exec(machineName);
  if (kn?.[1]) return Math.round((parseFloat(kn[1]) / 9.80665) * 10) / 10;
  const tons = /(\d+(?:\.\d+)?)\s*(?:tonnes?|tons?|t)\b/i.exec(machineName);
  if (tons?.[1]) return parseFloat(tons[1]);
  return null;
}

interface ProcessCostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: any) => void;
  editData?: any;
  bomItemData?: any;
  existingProcesses?: any[];
  defaultLocation?: string | undefined;
  currencySymbol?: string;
  conversionRate?: number;
  autoOpenCalculator?: boolean;
  liveProcessLines?: {
    process: string;
    machineClass: string;
    cycleTimeMin: number;
    featureBreakdown?: {
      name: string;
      featureType: string;
      timeSec: number;
      count: number;
    }[];
    featureOperations?: {
      operation: string | null;
      featureType: string;
      instances: unknown[];
    }[];
    catalogOperations?: {
      operations: string[];
      featureType: string;
      count: number;
      status: string;
    }[];
    machineSelection?: { balanced?: { candidate?: { machineId?: string | null } } };
  }[];
}

export function ProcessCostDialog({
  open,
  onOpenChange,
  onSubmit,
  editData,
  bomItemData,
  existingProcesses = [],
  defaultLocation,
  currencySymbol = '$',
  conversionRate = 1,
  autoOpenCalculator,
  liveProcessLines = [],
}: ProcessCostDialogProps) {
  const [opNbr, setOpNbr] = useState<number>(0);
  const location = defaultLocation ?? '';
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [operationChoice, setOperationChoice] = useState<string | null>(null);
  const [selectedProcessCalculatorId, setSelectedProcessCalculatorId] =
    useState<string>('');

  const [savedProcessRoute, setSavedProcessRoute] = useState<string>('');
  const [savedOperation, setSavedOperation] = useState<string>('');

  const [selectedMHRId, setSelectedMHRId] = useState<string>('');
  const [setupManning, setSetupManning] = useState<number | string>('');
  const [setupTime, setSetupTime] = useState<number | string>('');
  const [batchSize, setBatchSize] = useState<number | string>('');
  const [heads, setHeads] = useState<number | string>('');
  const [cycleTime, setCycleTime] = useState<number | string>('');
  const [partsPerCycle, setPartsPerCycle] = useState<number | string>('');
  const [scrap, setScrap] = useState<number | string>('');
  const [machineValue, setMachineValue] = useState<number | string>('');
  const [ownMachineRate, setOwnMachineRate] = useState<number | null>(null);
  const [ownLabourRate, setOwnLabourRate] = useState<number | null>(null);
  const ownRatesReadFor = useRef<string | null>(null);

  const [userOverrodeMHR, setUserOverrodeMHR] = useState(false);

  const [editDataApplied, setEditDataApplied] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [facilityId, setFacilityId] = useState<string | undefined>(undefined);
  const [facilityRateId, setFacilityRateId] = useState<string | undefined>(undefined);

  const [calculatorOpen, setCalculatorOpen] = useState<boolean>(false);
  const [calculatorTarget, setCalculatorTarget] = useState<string | null>(null);
  const [selectedCalculatorId, setSelectedCalculatorId] = useState<string>('');
  const [calculatorInputs, setCalculatorInputs] = useState<Record<string, any>>({});
  const calculatorInputsRef = useRef(calculatorInputs);
  useEffect(() => {
    calculatorInputsRef.current = calculatorInputs;
  }, [calculatorInputs]);
  const [calculatorInputProvenance, setCalculatorInputProvenance] = useState<
    Record<string, string>
  >({});
  const [calculatorInputGaps, setCalculatorInputGaps] = useState<Record<string, string>>(
    {},
  );
  const calculatorInputProvenanceRef = useRef<Record<string, string>>({});
  useEffect(() => {
    calculatorInputProvenanceRef.current = calculatorInputProvenance;
  }, [calculatorInputProvenance]);
  const [calculatorMatchedRowKeys, setCalculatorMatchedRowKeys] = useState<
    Record<string, Record<string, any> | Record<string, any>[]>
  >({});
  const [calculatorInputRefs, setCalculatorInputRefs] = useState<
    Record<string, SourceRef | null>
  >({});
  const matchedCurrentRowRef = useRef<HTMLTableRowElement | null>(null);
  const [userOverrodeCalculator, setUserOverrodeCalculator] = useState(false);
  const engineSeedRef = useRef<EngineCalculatorSeed | null>(null);
  const engineSeedsRef = useRef<Record<string, EngineCalculatorSeed>>({});
  const [cycleCalculation, setCycleCalculation] = useState<LineCalculation | null>(null);
  const [lineCalculatorId, setLineCalculatorId] = useState<string | null>(null);
  const machiningEditedRef = useRef<Set<string>>(new Set());
  const machiningMachineFieldsRef = useRef<Set<string>>(new Set());
  const machiningFilledRef = useRef<Record<string, unknown>>({});
  const [calculatorResults, setCalculatorResults] = useState<Record<string, any> | null>(
    null,
  );
  const [resultInputs, setResultInputs] = useState<Record<string, unknown>>({});
  useEffect(() => {
    setResultInputs(calculatorResults ? calculatorInputsRef.current : {});
  }, [calculatorResults]);
  const [calculatorError, setCalculatorError] = useState<string | null>(null);
  const [selectedLookupField, setSelectedLookupField] = useState<any>(null);
  const [showLookupTable, setShowLookupTable] = useState<boolean>(false);
  const [lookupTableData, setLookupTableData] = useState<any>(null);
  const lookupPicksMachine =
    (lookupTableData as { pickMachine?: boolean } | null)?.pickMachine === true;
  const lookupFieldLabel =
    (lookupTableData as { fieldLabel?: string } | null)?.fieldLabel ?? '';

  const {
    data: mhrData,
    isLoading: isLoadingMHR,
    error: mhrError,
  } = useMHRPickerRows(location || undefined, { enabled: open });

  const mhrRecords = useMemo(() => mhrData ?? [], [mhrData]);

  const hrRatesIndex = useMemo(() => buildHrRatesIndex(mhrRecords), [mhrRecords]);
  const processGroups = hrRatesIndex.processGroups;
  const categories = hrRatesIndex.categoriesOf(selectedGroup);

  const isLoadingCatalog = isLoadingMHR;
  const isLoadingCategories = isLoadingMHR;
  const catalogError = mhrError ?? null;

  const { data: catalogData } = useProcessCalculatorMappings(
    { limit: 1000 },
    { enabled: open },
  );
  const activeMappings = useMemo(
    () => (catalogData?.mappings ?? []).filter((m) => m.isActive),
    [catalogData],
  );

  const savedMHRId = editData?.mhrId || editData?.machineId || '';
  const { data: savedMHRRecord } = useMHRRecord(savedMHRId, {
    enabled: !!savedMHRId && open,
  });

  const {
    data: calculatorsData,
    isLoading: isLoadingCalculators,
    error: calculatorsError,
  } = useCalculators(PROCESS_DIALOG_CALCULATOR_QUERY, { enabled: open });
  const { data: selectedCalculator } = useCalculator(selectedCalculatorId, {
    enabled: !!selectedCalculatorId,
  });
  const selectedCalculatorIdRef = useRef(selectedCalculatorId);
  useEffect(() => {
    selectedCalculatorIdRef.current = selectedCalculatorId;
  }, [selectedCalculatorId]);
  const executeCalculator = useExecuteCalculator();

  const CYCLE_TIME_FIELD_NAMES = ['Total Time', 'Cycle Time'];
  const baseFieldName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const isCycleTimeField = (name: string) =>
    CYCLE_TIME_FIELD_NAMES.includes(baseFieldName(name));
  const computedCycleTime = useMemo(() => {
    if (!calculatorResults || !selectedCalculator?.fields) return null;
    const totalTimeField = selectedCalculator.fields.find((f: CalculatorField) =>
      isCycleTimeField(f.fieldName),
    );
    if (!totalTimeField) return null;
    const raw = calculatorResults[totalTimeField.fieldName];
    const hasError = raw && typeof raw === 'object' && 'error' in raw;
    if (hasError) return null;
    const value = raw?.value !== undefined ? raw.value : raw;
    if (typeof value !== 'number' || !isFinite(value)) return null;

    const totalTimeSec = value;
    const totalTimeMin = totalTimeSec / 60;
    const currentCycleTimeSec = parseFloat(cycleTime as string) || 0;
    const matchesCurrent =
      currentCycleTimeSec > 0 &&
      storableCycleSec(totalTimeSec) === storableCycleSec(currentCycleTimeSec);

    return {
      totalTimeSec,
      totalTimeMin,
      formula: totalTimeField.defaultValue || null,
      matchesCurrent,
      currentCycleTimeSec,
    };
  }, [calculatorResults, selectedCalculator?.fields, cycleTime]);

  const calculatorTrace = useMemo(
    () =>
      calculatorResults && selectedCalculator?.fields
        ? traceOfCalculator(selectedCalculator.fields, resultInputs, calculatorResults)
        : [],
    [calculatorResults, selectedCalculator?.fields, resultInputs],
  );
  const cycleWorking = useMemo(() => workingOf(calculatorTrace), [calculatorTrace]);
  const resultNumbers = useMemo(() => formulaNumbers(calculatorTrace), [calculatorTrace]);
  const lineWorking = useMemo(
    () =>
      cycleCalculation?.calculatorId &&
      cycleCalculation.calculatorId === selectedCalculatorId
        ? lineWorkingOf(cycleCalculation.calculatorRun?.trace)
        : null,
    [cycleCalculation, selectedCalculatorId],
  );

  const SM_LOOKUP_PARAM_DEPS: Record<string, string[]> = {
    manual_stroke: ['Thickness', 'Recommended Force', 'Selected Tonnage', 'Complexity'],
    tool_setup: ['Recommended Force', 'Selected Tonnage'],
  };

  const FIELD_NAME_EXTRA_DEPS: Record<string, string[]> = {
    'Cutting Speed': ['Laser Machine Power'],
    'Piercing Time Per Start': ['Laser Machine Power'],
  };

  const relevantFieldNames = useMemo(() => {
    if (!selectedCalculator?.fields || calculatorTarget !== 'cycleTime') return null;
    const fields = selectedCalculator.fields as any[];
    const byName = new Map<string, any>();
    for (const f of fields) byName.set(f.fieldName, f);
    for (const f of fields)
      if (!byName.has(baseFieldName(f.fieldName)))
        byName.set(baseFieldName(f.fieldName), f);
    const targetField = fields.find((f) => isCycleTimeField(f.fieldName));
    if (!targetField) return null;

    const visited = new Set<string>();
    const resolve = (fieldName: string) => {
      const f = byName.get(fieldName) ?? byName.get(baseFieldName(fieldName));
      if (!f || visited.has(f.fieldName)) return;
      visited.add(f.fieldName);
      const formula = typeof f.defaultValue === 'string' ? f.defaultValue : '';
      for (const ref of formula.match(/\{([^}]+)\}/g) ?? []) resolve(ref.slice(1, -1));
      if (f.dataSource === SM_LOOKUP_DATA_SOURCE && f.sourceField) {
        for (const dep of SM_LOOKUP_PARAM_DEPS[f.sourceField] ?? []) resolve(dep);
      }
      for (const dep of FIELD_NAME_EXTRA_DEPS[fieldName] ?? []) resolve(dep);
    };
    resolve(targetField.fieldName);
    return visited;
  }, [selectedCalculator, calculatorTarget]);

  const hasErrors = mhrError || catalogError || calculatorsError;

  const getSuggestedOpNbr = () => {
    if (!existingProcesses || existingProcesses.length === 0) return 10;
    const maxOpNbr = Math.max(...existingProcesses.map((p) => p.opNbr || 0));
    return maxOpNbr + 10;
  };

  const groupOptions = useMemo(
    () => optionsKeepingSelection(processGroups, selectedGroup),
    [processGroups, selectedGroup],
  );
  const categoryOptions = useMemo(
    () => optionsKeepingSelection(categories, selectedCategory),
    [categories, selectedCategory],
  );
  const notInCatalog = (list: readonly string[], v: string) =>
    !isLoadingMHR && !!v && !list.includes(v);

  const processFullySelected = !!(selectedGroup && selectedCategory);

  const isNonMachineOperation = !!(
    savedProcessRoute === 'Raw Material' ||
    selectedGroup === 'Packing & Delivery' ||
    (savedProcessRoute === 'General' && savedOperation === 'General')
  );

  const matchesSelection = useCallback(
    (r: MachineRowForSelection): boolean =>
      matchesProcessAndCategory(r, selectedGroup, selectedCategory),
    [selectedGroup, selectedCategory],
  );

  const categoryMachineClasses = hrRatesIndex.machineClassesOf(
    selectedGroup,
    selectedCategory,
  );

  const catalogFeatureTypeByOperation = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of activeMappings) {
      if (!m.machineClass || !categoryMachineClasses.has(m.machineClass)) continue;
      for (const op of m.taxonomy?.operations ?? []) {
        if (op.operationCategory && op.featureType && !map.has(op.operationCategory)) {
          map.set(op.operationCategory, op.featureType);
        }
      }
    }
    return map;
  }, [activeMappings, categoryMachineClasses]);

  const categoryCatalogOperations = useMemo(
    () =>
      activeMappings
        .filter((m) => m.machineClass && categoryMachineClasses.has(m.machineClass))
        .flatMap((m) => m.taxonomy?.operations ?? []),
    [activeMappings, categoryMachineClasses],
  );

  const savedLiveOperation = useMemo(
    () =>
      resolveSavedOperation(
        liveProcessLines,
        savedOperation,
        editData?.machineClass ?? '',
      ),
    [liveProcessLines, savedOperation, editData?.machineClass],
  );

  const filteredMHR = useMemo(() => {
    if (isNonMachineOperation) return [];
    const base: MachineListRow[] = mhrRecords;
    const locLower = location.toLowerCase();

    const byLoc = (arr: MachineListRow[]) =>
      !location ? arr : arr.filter((r) => r.location.toLowerCase() === locLower);

    const byCategory = (arr: MachineListRow[]) => {
      if (!processFullySelected) return arr;
      return arr.filter(matchesSelection);
    };

    const withSavedMachines = (list: MachineListRow[]): MachineListRow[] => {
      let result = list;
      if (savedMHRRecord && !result.some((r) => r.id === savedMHRRecord.id)) {
        if (!selectedCategory || matchesSelection(savedMHRRecord)) {
          result = [savedMHRRecord, ...result];
        }
      }
      return result;
    };

    const dbLoc = byLoc(base);
    const dbMatch = byCategory(dbLoc);
    const dbResult =
      dbMatch.length > 0
        ? dbMatch
        : dbLoc.length > 0 && !processFullySelected
          ? dbLoc
          : null;
    if (dbResult && dbResult.length > 0) return withSavedMachines(dbResult);

    return withSavedMachines([]);
  }, [
    mhrRecords,
    location,
    selectedCategory,
    matchesSelection,
    savedMHRRecord,
    processFullySelected,
    isNonMachineOperation,
  ]);

  const { data: selectedMHRRecord } = useMHRRecord(selectedMHRId, {
    enabled: !!selectedMHRId && open,
  });
  const selectedMHR = useMemo(
    () =>
      filteredMHR.some((r) => r.id === selectedMHRId)
        ? (selectedMHRRecord ?? undefined)
        : undefined,
    [filteredMHR, selectedMHRId, selectedMHRRecord],
  );

  const machineLabour = useMemo(() => {
    const rate = Number(selectedMHR?.usdLhrTotal);
    if (!selectedMHR || !(rate > 0)) return null;
    const source = selectedMHR.laborRateSource as string | undefined;
    return {
      rate,
      wageGrade: (selectedMHR.wageGrade as string | undefined) || null,
      machineName: selectedMHR.machineName as string | undefined,
      isBenchmark: source === 'benchmark' || source === 'lhr_benchmark',
    };
  }, [selectedMHR]);

  const shiftPatternHoursPerDayFromMachine = useMemo(() => {
    const shifts = Number(selectedMHR?.shiftsPerDay);
    const hours = Number(selectedMHR?.hoursPerShift);
    if (!(shifts > 0) || !(hours > 0)) return undefined;
    return shifts * hours;
  }, [selectedMHR]);

  const selectedMachineClass = useMemo(() => {
    const fromMachine = selectedMHR?.machineClass;
    if (fromMachine) return String(fromMachine);
    if (categoryMachineClasses.size === 1) return [...categoryMachineClasses][0]!;
    if (
      editData?.machineClass &&
      categoryMachineClasses.has(String(editData.machineClass))
    )
      return String(editData.machineClass);
    if (!savedMHRId && categoryMachineClasses.size === 0 && editData?.machineClass)
      return String(editData.machineClass);
    return '';
  }, [selectedMHR, categoryMachineClasses, savedMHRId, editData]);

  const calculatorMappingsForClass = useMemo(
    () => calculatorMappingsForMachineClass(activeMappings, selectedMachineClass),
    [activeMappings, selectedMachineClass],
  );

  const isStationLine = !!savedOperation && savedOperation === savedProcessRoute;
  const classCatalogRow = useMemo(
    () =>
      unambiguousMapping(
        identityMappings(
          calculatorMappingsForMachineClass(
            catalogData?.mappings ?? [],
            selectedMachineClass,
          ),
        ),
        null,
        isStationLine,
      ),
    [catalogData, selectedMachineClass, isStationLine],
  );

  const savedMachineId = editData
    ? String(editData.mhrId || editData.machineId || '')
    : '';
  const onSavedMachine = !!savedMachineId && selectedMHRId === savedMachineId;
  const savedOperationApplies = keepsSavedOperation(
    editData?.machineClass,
    selectedMachineClass,
    onSavedMachine,
  );
  const categoryOperation = useMemo(
    () =>
      activeMappings.find(
        (m) => m.machineClass && categoryMachineClasses.has(m.machineClass),
      )?.operation ?? null,
    [activeMappings, categoryMachineClasses],
  );
  const operationOptionsWithSaved = useMemo(
    (): LiveOperationOption[] =>
      selectedCategory
        ? operationChoices({
            lines: liveProcessLines,
            machineClasses: categoryMachineClasses,
            featureTypeByOperation: catalogFeatureTypeByOperation,
            catalogOperations: categoryCatalogOperations,
            savedOperation: savedOperationApplies ? savedLiveOperation : '',
            savedApplies: savedOperationApplies,
            categoryOperation,
          })
        : [],
    [
      selectedCategory,
      liveProcessLines,
      categoryMachineClasses,
      catalogFeatureTypeByOperation,
      categoryCatalogOperations,
      savedLiveOperation,
      savedOperationApplies,
      categoryOperation,
    ],
  );
  const selectedOperation = effectiveOperation({
    choice: operationChoice,
    options: operationOptionsWithSaved,
    savedOperation: savedLiveOperation,
    savedApplies: savedOperationApplies,
  });
  const selectedMapping = useMemo(
    () =>
      unambiguousMapping(calculatorMappingsForClass, selectedOperation, isStationLine),
    [calculatorMappingsForClass, selectedOperation, isStationLine],
  );
  useEffect(() => {
    if (!open) setOperationChoice(null);
  }, [open]);
  const lineIdentity = resolveLineIdentity({
    savedMachineClass: editData?.machineClass,
    savedProcessRoute,
    savedOperation,
    selectedMachineClass,
    selectedOperation,
    classCatalog: classCatalogRow
      ? {
          processRoute: classCatalogRow.processRoute,
          operation: classCatalogRow.operation,
        }
      : null,
    sameMachine: onSavedMachine,
  });

  const availableCalculators = calculatorMappingsForClass;

  const calculatorIdsForGroup = useMemo(() => {
    if (!selectedGroup || !catalogData || !calculatorsData?.calculators) return null;
    const ids = new Set<string>();
    for (const mapping of activeMappings) {
      if (mapping.processGroup !== selectedGroup) continue;
      if (mapping.calculatorId) {
        ids.add(mapping.calculatorId);
      } else if (mapping.calculatorName) {
        const match = calculatorsData.calculators.find(
          (c: any) => c.name === mapping.calculatorName,
        );
        if (match) ids.add(match.id);
      }
    }
    return ids;
  }, [selectedGroup, catalogData, activeMappings, calculatorsData]);

  const calculatorsForDropdown = useMemo(() => {
    const all = calculatorsData?.calculators ?? [];
    const scoped =
      !calculatorIdsForGroup || calculatorIdsForGroup.size === 0
        ? all
        : all.filter((c: any) => calculatorIdsForGroup.has(c.id));
    return selectedCalculator && !scoped.some((c) => c.id === selectedCalculator.id)
      ? [...scoped, selectedCalculator]
      : scoped;
  }, [calculatorsData, calculatorIdsForGroup, selectedCalculator]);

  const resolveCalculatorId = useCallback(
    (mapping: any): string | null => {
      if (!mapping) return null;
      if (mapping.calculatorId) return mapping.calculatorId;
      if (mapping.calculatorName && calculatorsData?.calculators) {
        return (
          calculatorsData.calculators.find((c: any) => c.name === mapping.calculatorName)
            ?.id ?? null
        );
      }
      return null;
    },
    [calculatorsData],
  );

  const tappingCalculatorId = useMemo(
    () =>
      calculatorsData?.calculators?.find((c: any) => c.name === 'Machining - Tapping')
        ?.id ?? null,
    [calculatorsData],
  );
  const bendingCalculatorId = useMemo(
    () =>
      calculatorsData?.calculators?.find(
        (c: any) => c.name === 'Sheet Metal - Bending Manufacturing',
      )?.id ?? null,
    [calculatorsData],
  );

  const defaultCalculatorForOperation = useMemo(
    () => resolveCalculatorId(selectedMapping),
    [selectedMapping, resolveCalculatorId],
  );
  const savedLineClass =
    (editData as { machineClass?: string | null } | null | undefined)?.machineClass ?? '';
  const keepsLineIdentity =
    (operationChoice == null || operationChoice === savedLiveOperation) &&
    (!savedLineClass || !selectedMachineClass || selectedMachineClass === savedLineClass);
  const lineCalculator = keepsLineIdentity ? lineCalculatorId : null;
  const defaultCalculatorId = lineCalculator ?? defaultCalculatorForOperation;

  const ambiguousCalculatorChoices = useMemo(() => {
    if (lineCalculator || selectedMapping || calculatorMappingsForClass.length < 2)
      return [] as {
        operation: string;
        calculatorId: string | null;
        calculatorName: string;
      }[];
    const repeated = new Set(
      calculatorMappingsForClass
        .map((m) => m.operation)
        .filter((op, i, all) => all.indexOf(op) !== i),
    );
    return calculatorMappingsForClass.map((m) => ({
      operation:
        repeated.has(m.operation) && m.processGroup
          ? `${m.operation} (${m.processGroup})`
          : m.operation,
      calculatorId: resolveCalculatorId(m),
      calculatorName: String(m.calculatorName ?? ''),
    }));
  }, [lineCalculator, selectedMapping, calculatorMappingsForClass, resolveCalculatorId]);

  const backfilledFromMachineRef = useRef(false);
  useEffect(() => {
    if (!open) {
      backfilledFromMachineRef.current = false;
      return;
    }
    if (backfilledFromMachineRef.current) return;
    if (!editData || !editDataApplied) return;
    if (selectedGroup && selectedCategory) {
      backfilledFromMachineRef.current = true;
      return;
    }

    let derived: { processGroup?: string; category?: string };
    if (savedMHRId) {
      if (!savedMHRRecord) return;
      const g = effectiveProcessGroupOf(savedMHRRecord);
      const c = mhrCategoryOf(savedMHRRecord);
      derived = {
        ...(g !== '-' ? { processGroup: g } : {}),
        ...(c !== '-' ? { category: c } : {}),
      };
    } else {
      if (isLoadingMHR) return;
      derived = hrRatesIndex.selectionForMachineClass(
        editData.machineClass ?? '',
        selectedGroup,
      );
      if (!derived.category && editData.machineClass) {
        if (!catalogData) return;
        const row = activeMappings.find(
          (m) =>
            m.machineClass === editData.machineClass &&
            (!selectedGroup || m.processGroup === selectedGroup),
        );
        if (row)
          derived = {
            processGroup: row.processGroup,
            category: row.processRoute || row.operation,
          };
      }
    }
    if (!selectedGroup && derived.processGroup) setSelectedGroup(derived.processGroup);
    if (!selectedCategory && derived.category) setSelectedCategory(derived.category);
    backfilledFromMachineRef.current = true;
  }, [
    open,
    editData,
    editDataApplied,
    savedMHRId,
    savedMHRRecord,
    isLoadingMHR,
    hrRatesIndex,
    catalogData,
    activeMappings,
    selectedGroup,
    selectedCategory,
  ]);

  useEffect(() => {
    if (!processFullySelected || userOverrodeMHR) return;
    const currentValid =
      selectedMHRId && filteredMHR.some((r) => String(r.id) === String(selectedMHRId));
    if (currentValid) return;
    const liveForCategory = liveProcessLines.filter((l) =>
      categoryMachineClasses.has(l.machineClass),
    );
    const lineProcess =
      operationOptionsWithSaved.find((o) => o.value === selectedOperation)?.lineProcess ??
      selectedOperation;
    const liveLine = engineLineForEdit(
      liveForCategory,
      editData?.machineClass,
      lineProcess,
    );
    const engineMachineId = liveLine?.machineSelection?.balanced?.candidate?.machineId;
    if (
      engineMachineId &&
      filteredMHR.some((r) => String(r.id) === String(engineMachineId))
    ) {
      setSelectedMHRId(String(engineMachineId));
    }
  }, [
    processFullySelected,
    filteredMHR,
    userOverrodeMHR,
    selectedMHRId,
    liveProcessLines,
    categoryMachineClasses,
    selectedOperation,
    operationOptionsWithSaved,
    editData?.machineClass,
  ]);

  useEffect(() => {
    setUserOverrodeCalculator(false);
  }, [selectedGroup, selectedCategory, calculatorTarget, operationChoice]);

  useEffect(() => {
    if (!calculatorOpen || calculatorTarget !== 'cycleTime') return;
    if (userOverrodeCalculator) return;
    if (defaultCalculatorId && selectedCalculatorId !== defaultCalculatorId) {
      setSelectedCalculatorId(defaultCalculatorId);
    }
  }, [
    calculatorOpen,
    calculatorTarget,
    userOverrodeCalculator,
    defaultCalculatorId,
    selectedCalculatorId,
  ]);

  const calculatorIdentityRef = useRef<CalculatorIdentity>({
    machineClass: selectedMachineClass,
    operationChoice,
  });
  useEffect(() => {
    const previous = calculatorIdentityRef.current;
    calculatorIdentityRef.current = {
      machineClass: selectedMachineClass,
      operationChoice,
    };
    const next = calculatorSwitch(
      previous,
      calculatorIdentityRef.current,
      defaultCalculatorForOperation,
      selectedCalculatorIdRef.current,
    );
    if (next == null) return;
    setSelectedCalculatorId(next);
    setCalculatorInputs({});
    setCalculatorInputProvenance({});
    setCalculatorResults(null);
    setCalculatorError(null);
  }, [selectedMachineClass, operationChoice, defaultCalculatorForOperation]);

  useEffect(() => {
    if (!savedMHRRecord || !selectedMachineClass || userOverrodeMHR) return;
    const savedClass = (savedMHRRecord as any).machineClass;
    if (savedClass && savedClass !== selectedMachineClass) {
      setSelectedMHRId('');
    }
  }, [savedMHRRecord, selectedMachineClass, userOverrodeMHR]);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const openCalculation = (): LineCalculation | null => {
    if (!selectedCalculatorId || !selectedCalculator) return null;
    const seed =
      engineSeedRef.current?.calculatorId === selectedCalculatorId
        ? engineSeedRef.current
        : (engineSeedsRef.current[selectedCalculatorId] ?? null);
    const fields: CalculatorField[] = selectedCalculator.fields ?? [];
    const inputs = calculatorInputsRef.current;
    const lookupMatches = Object.fromEntries(
      fields.flatMap((f) => {
        const row = calculatorMatchedRowKeys[f.fieldName];
        const table = seed?.lookupMatches[f.fieldName]?.table ?? f.sourceTable;
        return row && !Array.isArray(row) && table ? [[f.fieldName, { table, row }]] : [];
      }),
    );
    const version = (selectedCalculator as { version?: unknown }).version;
    return {
      calculatorId: selectedCalculatorId,
      calculatorVersion: Number.isInteger(version) ? Number(version) : null,
      calculatorRun: runOfCalculator({
        fields,
        inputs,
        results: calculatorResults,
        provenance: calculatorInputProvenance,
        lookupMatches,
        evidence: Object.fromEntries(
          Object.entries(seed?.evidence ?? {}).filter(
            ([f]) => String(seed?.inputs[f]) === String(inputs[f]),
          ),
        ),
        refs: Object.fromEntries(
          fields.map((f) => [f.fieldName, sourceRefFor(f.fieldName) ?? null]),
        ),
      }),
    };
  };
  const handleCalculatorValue = (value: number | string) => {
    if (calculatorTarget === 'setupManning') setSetupManning(round2(Number(value)));
    else if (calculatorTarget === 'setupTime') setSetupTime(round2(Number(value)));
    else if (calculatorTarget === 'batchSize') setBatchSize(round2(Number(value)));
    else if (calculatorTarget === 'cycleTime') {
      setCycleTime(storableCycleSec(Number(value)));
      setCycleCalculation(openCalculation());
    } else if (calculatorTarget === 'partsPerCycle')
      setPartsPerCycle(round2(Number(value)));
    else if (calculatorTarget === 'heads') setHeads(round2(Number(value)));
    else if (calculatorTarget === 'scrap') setScrap(round2(Number(value)));
    else if (calculatorTarget === 'machineValue') setMachineValue(round2(Number(value)));
    else if (calculatorTarget === 'processCalculator') {
      // For process calculator, the value is used automatically from calculator results
      // The calculator ID is already set, so we just close the panel
      // The actual values would be set from calculator results in handleExecuteCalculator
    }

    setCalculatorOpen(false);
    setCalculatorResults(null);
    setCalculatorError(null);
    setCalculatorInputs({});
    setCalculatorInputProvenance({});
    setCalculatorInputRefs({});
    setCalculatorInputGaps({});
    if (calculatorTarget !== 'processCalculator') {
      setSelectedCalculatorId('');
    }
    setCalculatorTarget(null);
  };

  const MACHINE_FIELD_NAMES = [
    'Selected Tonnage',
    'Machine Name',
    'Laser Machine Power',
    'Cutting Speed',
    'Piercing Time Per Start',
  ];
  const isMachineDependentField = (fieldName: string) =>
    MACHINE_FIELD_NAMES.includes(fieldName) ||
    (selectedCalculator?.fields ?? []).some(
      (f: CalculatorField) =>
        f.fieldName === fieldName &&
        f.dataSource === SM_LOOKUP_DATA_SOURCE &&
        f.sourceField === 'manual_stroke',
    );

  const strokeComplexity = (inputs: Record<string, any>) =>
    strokeComplexityOf(inputs.Complexity, bomItemData?.complexity);

  const lookupManualStroke = async (
    thickness: number,
    tonnage: number,
    complexity: 'simple' | 'complex',
  ) => {
    const lookup = await calculatorsApi.sheetMetalLookup('manual_stroke', {
      thickness_mm: thickness,
      tonnage,
      complexity,
      ...(selectedMHR?.machineName ? { machine_name: selectedMHR.machineName } : {}),
    });
    return describeStrokeLookup(lookup, {
      thicknessMm: thickness,
      tonnage,
      complexity,
      machineName: selectedMHR?.machineName ?? null,
    });
  };

  const handleExecuteCalculator = async () => {
    if (!selectedCalculatorId) return;
    setCalculatorError(null);
    try {
      const result = await executeCalculator.mutateAsync({
        calculatorId: selectedCalculatorId,
        inputValues: calculatorInputs,
      });
      if (!result.success) {
        setCalculatorError('Calculation failed — the server did not return a result.');
        return;
      }

      const lookupField = selectedCalculator?.fields?.find(
        (f: CalculatorField) =>
          f.dataSource === SM_LOOKUP_DATA_SOURCE &&
          f.sourceField === 'manual_stroke' &&
          !calculatorInputs[f.fieldName],
      );

      const toolSetupField = selectedCalculator?.fields?.find(
        (f: CalculatorField) =>
          f.dataSource === SM_LOOKUP_DATA_SOURCE &&
          f.sourceField === 'tool_setup' &&
          !calculatorInputs[f.fieldName],
      );

      if (lookupField || toolSetupField) {
        const thickness = parseFloat(calculatorInputs.Thickness);
        const selectedTonnage = Number(calculatorInputs['Selected Tonnage']);
        const requiredTonnage = Number(result.results?.['Recommended Force']);
        const tonnage = selectedTonnage > 0 ? selectedTonnage : requiredTonnage;
        const complexity = strokeComplexity(calculatorInputs);
        const updatedInputs = { ...calculatorInputs };
        let changed = false;

        if (lookupField && thickness > 0 && tonnage > 0) {
          const lookupTable = 'sm_lookup_manual_stroke';
          const stroke = await lookupManualStroke(thickness, tonnage, complexity);
          if (stroke) {
            updatedInputs[lookupField.fieldName] = stroke.value;
            changed = true;
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              [lookupField.fieldName]: stroke.provenance,
            }));
            setCalculatorMatchedRowKeys((prev) => {
              const next = { ...prev };
              if (stroke.matchedRows) next[lookupField.fieldName] = stroke.matchedRows;
              else delete next[lookupField.fieldName];
              return next;
            });
          } else {
            setCalculatorError(
              `Cycle time unavailable — no seeded row in ${lookupTable} for thickness ${thickness}mm, ` +
                `tonnage ${tonnage}T, ${complexity} complexity. Add real data to this table to resolve.`,
            );
            return;
          }
        }

        if (toolSetupField && tonnage > 0) {
          const lookup = await calculatorsApi.sheetMetalLookup('tool_setup', {
            setup_type: 'press',
            key_value: tonnage,
          });
          if (typeof lookup?.value === 'number') {
            updatedInputs[toolSetupField.fieldName] = lookup.value;
            changed = true;
            const rowCols = extractRowColumns((lookup as any).row);
            if (rowCols)
              setCalculatorMatchedRowKeys((prev) => ({
                ...prev,
                [toolSetupField.fieldName]: rowCols,
              }));
          } else {
            setCalculatorError(
              `Setup time unavailable — no seeded row in sm_lookup_tool_setup for tonnage ${tonnage}T. ` +
                `Add real data to this table to resolve.`,
            );
            return;
          }
        }

        if (changed) {
          setCalculatorInputs(updatedInputs);
          const finalResult = await executeCalculator.mutateAsync({
            calculatorId: selectedCalculatorId,
            inputValues: updatedInputs,
          });
          if (finalResult.success) setCalculatorResults(finalResult.results);
          return;
        }
      }

      setCalculatorResults(result.results);
    } catch (error: any) {
      setCalculatorError(error?.message || 'Calculation request failed.');
    }
  };

  const machiningCalculatorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of activeMappings as any[]) {
      if (m.processGroup === 'Machining' && m.calculatorId) ids.add(m.calculatorId);
    }
    return ids;
  }, [activeMappings]);

  const machinePickRef = (fieldName: string): SourceRef | undefined => {
    if (!machiningMachineFieldsRef.current.has(fieldName) || !selectedMHR?.id)
      return undefined;
    const seed =
      engineSeedRef.current?.calculatorId === selectedCalculatorId
        ? engineSeedRef.current
        : (engineSeedsRef.current[selectedCalculatorId] ?? null);
    return {
      kind: 'machine',
      machineId: selectedMHR.id,
      machineName: selectedMHR.machineName,
      column: runsOnLiveTool(seed?.refs)
        ? 'specs.live_tooling_speed_rpm'
        : 'specs.spindle_speed_rpm',
    };
  };

  const onMachiningKeyEdited = (fieldName: string) => {
    if (!selectedCalculatorId || !machiningCalculatorIds.has(selectedCalculatorId))
      return;
    const field = (selectedCalculator?.fields ?? []).find(
      (f: CalculatorField) => f.fieldName === fieldName,
    );
    if (!field || field.dataSource === MACHINING_LOOKUP_DATA_SOURCE) return;
    if (isCleared(calculatorInputsRef.current[fieldName])) {
      machiningEditedRef.current.delete(fieldName);
      setCalculatorInputProvenance((prev) => ({
        ...prev,
        [fieldName]: CLEARED_PROVENANCE,
      }));
      setCalculatorInputRefs((prev) => ({ ...prev, [fieldName]: null }));
      return;
    }
    if (
      !isEntry(
        machiningEditedRef.current.has(fieldName),
        machiningFilledRef.current[fieldName],
        calculatorInputsRef.current[fieldName],
      )
    )
      return;
    machiningEditedRef.current.add(fieldName);
    setCalculatorInputProvenance((prev) => ({
      ...prev,
      [fieldName]: 'Entered in the calculator',
    }));
    setCalculatorInputRefs((prev) => ({ ...prev, [fieldName]: null }));
  };

  const autoPopulateFromBOM = async () => {
    if (!bomItemData || !selectedCalculator) return;

    if (machiningCalculatorIds.has(selectedCalculatorId)) {
      const seed =
        engineSeedRef.current?.calculatorId === selectedCalculatorId
          ? engineSeedRef.current
          : (engineSeedsRef.current[selectedCalculatorId] ?? null);
      machiningEditedRef.current = new Set();
      machiningFilledRef.current = seed ? { ...seed.inputs } : {};
      machiningMachineFieldsRef.current = machineFieldsOf(seed?.refs);
      setCalculatorInputs(seed ? { ...seed.inputs } : {});
      setCalculatorInputProvenance(seed ? { ...seed.provenance } : {});
      setCalculatorInputRefs({});
      setCalculatorInputGaps({});
      setCalculatorMatchedRowKeys(
        seed
          ? Object.fromEntries(
              Object.entries(seed.lookupMatches).map(([f, m]) => [f, m.row]),
            )
          : {},
      );
      return;
    }

    const realBendLineMm = longestBendLineMm(bomItemData?.featureGraph);
    const bendLineLengthMm =
      realBendLineMm ?? Math.max(bomItemData.maxLength || 0, bomItemData.maxWidth || 0);
    const bomFieldMapping: Record<string, any> = {
      weight: bomItemData.weight || bomItemData.unitWeight,
      unitWeight: bomItemData.unitWeight || bomItemData.weight,
      Weight: bomItemData.weight || bomItemData.unitWeight,
      'Weight(kg)': bomItemData.weight || bomItemData.unitWeight,

      length: bomItemData.length || bomItemData.maxLength,
      maxLength: bomItemData.maxLength || bomItemData.length,
      ...(selectedCalculatorId !== tappingCalculatorId
        ? { Length: bomItemData.length || bomItemData.maxLength }
        : {}),
      'Max Length': bomItemData.maxLength || bomItemData.length,
      'Max Length(mm)': bomItemData.maxLength || bomItemData.length,

      width: bomItemData.width || bomItemData.maxWidth,
      maxWidth: bomItemData.maxWidth || bomItemData.width,
      Width: bomItemData.width || bomItemData.maxWidth,
      'Max Width': bomItemData.maxWidth || bomItemData.width,
      'Max Width(mm)': bomItemData.maxWidth || bomItemData.width,

      height: bomItemData.height || bomItemData.maxHeight,
      maxHeight: bomItemData.maxHeight || bomItemData.height,
      Height: bomItemData.height || bomItemData.maxHeight,
      'Max Height': bomItemData.maxHeight || bomItemData.height,
      'Max Height(mm)': bomItemData.maxHeight || bomItemData.height,

      surfaceArea: bomItemData.surfaceArea,
      'Surface Area': bomItemData.surfaceArea,
      'Surface Area(mm²)': bomItemData.surfaceArea,

      'Cutting Length': bomItemData.cutLengthMm,
      'Length Of Cut (mm)': bomItemData.cutLengthMm,
      'Length Of Cut': bomItemData.cutLengthMm,
      'No Of Starts': bomItemData.pierceCount,
      'No Of Bends': bomItemData.bendCount,
      Thickness: bomItemData.sheetThicknessMm,
      'Thickness (mm)': bomItemData.sheetThicknessMm,
      ...(bomItemData.bendCount > 0 &&
      (realBendLineMm ?? (bomItemData.maxLength || bomItemData.maxWidth))
        ? {
            'Bending Line Length': bendLineLengthMm,
            'Bending Line Length (mm)': bendLineLengthMm,
          }
        : {}),
      ...(bomItemData.sheetThicknessMm > 0
        ? {
            'Shoulder Width': 8 * bomItemData.sheetThicknessMm,
            'Shoulder Width (mm)': 8 * bomItemData.sheetThicknessMm,
          }
        : {}),
      'Lot Size': batchSize,

      ...(effectiveMachineRate > 0 ? { 'MHR per Hour': effectiveMachineRate } : {}),
      ...(effectiveLaborRate > 0 ? { 'LHR per Hour': effectiveLaborRate } : {}),

      ...(Array.isArray(editData?.featureBreakdown)
        ? (() => {
            const fb = editData.featureBreakdown as {
              name: string;
              timeSec: number;
              featureType: string;
              count: number;
            }[];
            const byType = (t: string) => fb.find((f) => f.featureType === t);
            const methodEntry = fb.find((f) => f.featureType === 'inspection_method');
            const hole = byType('hole');
            const bend = byType('bend');
            const thread = byType('thread');
            const thickness = byType('thickness');
            const dimension = byType('dimension');
            const visualBase = byType('visual_base');
            return {
              Method: methodEntry
                ? methodEntry.name.replace(/^Method:\s*/, '')
                : undefined,
              'Visual Pass Base': visualBase?.timeSec,
              'Holes to Inspect': hole?.count ?? 0,
              'Hole Check Time': hole?.timeSec ?? 0,
              'Bends to Inspect': bend?.count ?? 0,
              'Bend Check Time': bend?.timeSec ?? 0,
              'Threads to Inspect': thread?.count ?? 0,
              'Thread Gauge Time': thread?.timeSec ?? 0,
              'Has Thickness Check': thickness ? 1 : 0,
              'Thickness Check Time': thickness?.timeSec ?? 0,
              'Has Dimension Check': dimension ? 1 : 0,
              'Dimension Check Time': dimension?.timeSec ?? 0,
            };
          })()
        : {}),

      ...(Array.isArray(editData?.featureBreakdown)
        ? (() => {
            const pemRows = (
              editData.featureBreakdown as {
                name: string;
                timeSec: number;
                featureType: string;
                count: number;
              }[]
            ).filter((f) => f.featureType === 'pem_insertion');
            if (pemRows.length === 0) return {};
            const totalCount = pemRows.reduce((s, r) => s + r.count, 0);
            const totalSec = pemRows.reduce((s, r) => s + r.timeSec, 0);
            if (totalCount === 0) return {};
            return {
              'Insertion Cycle Time': totalSec / totalCount,
              'No Of Insertions': totalCount,
            };
          })()
        : {}),
    };

    const bomFieldProvenance: Record<string, string> = {
      weight: 'CAD/BOM part weight',
      unitWeight: 'CAD/BOM part weight',
      Weight: 'CAD/BOM part weight',
      'Weight(kg)': 'CAD/BOM part weight',
      length: 'CAD/BOM part geometry — length',
      maxLength: 'CAD/BOM part geometry — max length',
      Length: 'CAD/BOM part geometry — length',
      'Max Length': 'CAD/BOM part geometry — max length',
      'Max Length(mm)': 'CAD/BOM part geometry — max length',
      width: 'CAD/BOM part geometry — width',
      maxWidth: 'CAD/BOM part geometry — max width',
      Width: 'CAD/BOM part geometry — width',
      'Max Width': 'CAD/BOM part geometry — max width',
      'Max Width(mm)': 'CAD/BOM part geometry — max width',
      height: 'CAD/BOM part geometry — height',
      maxHeight: 'CAD/BOM part geometry — max height',
      Height: 'CAD/BOM part geometry — height',
      'Max Height': 'CAD/BOM part geometry — max height',
      'Max Height(mm)': 'CAD/BOM part geometry — max height',
      surfaceArea: 'CAD feature extraction — surface area',
      'Surface Area': 'CAD feature extraction — surface area',
      'Surface Area(mm²)': 'CAD feature extraction — surface area',
      'Cutting Length': 'CAD feature extraction — total cut path length',
      'Length Of Cut (mm)': 'CAD feature extraction — total cut path length',
      'Length Of Cut': 'CAD feature extraction — total cut path length',
      'No Of Starts': 'CAD feature extraction — pierce/start count',
      'No Of Bends': 'CAD feature extraction — bend count',
      Thickness: 'BOM sheet thickness',
      'Thickness (mm)': 'BOM sheet thickness',
      'Bending Line Length':
        realBendLineMm != null
          ? 'CAD feature extraction — longest bend line'
          : 'CAD/BOM part geometry — longest flat-pattern edge (bend-line proxy: this analysis has no per-bend lengths)',
      'Bending Line Length (mm)':
        realBendLineMm != null
          ? 'CAD feature extraction — longest bend line'
          : 'CAD/BOM part geometry — longest flat-pattern edge (bend-line proxy: this analysis has no per-bend lengths)',
      'Shoulder Width':
        'V-die opening = 8 × sheet thickness (same rule of thumb machine selection already uses)',
      'Shoulder Width (mm)':
        'V-die opening = 8 × sheet thickness (same rule of thumb machine selection already uses)',
      'Lot Size': 'Batch Size entered above in this process cost form',
      'MHR per Hour': `Applied machine rate — ${
        selectedMHR
          ? selectedMHR.machineName
          : savedMHRRecord
            ? (savedMHRRecord as any).machineName
            : 'no HR Rates machine linked (not costed)'
      }${
        selectedMHR?.location
          ? ` · ${selectedMHR.location}`
          : editData?.location
            ? ` · ${editData.location}`
            : location
              ? ` · ${location}`
              : ''
      } (Resources & Location above)`,
      'LHR per Hour': `Applied labour rate — ${
        machineLabour
          ? `${machineLabour.machineName ?? 'selected machine'}${machineLabour.wageGrade ? ` · wage grade ${machineLabour.wageGrade}` : ''}`
          : 'no HR Rates machine labour rate (not costed)'
      }${
        selectedMHR?.location
          ? ` · ${selectedMHR.location}`
          : editData?.location
            ? ` · ${editData.location}`
            : location
              ? ` · ${location}`
              : ''
      } (Resources & Location above)`,
      Method:
        'Inspection Engine — method escalated from tolerance/GD&T (Feature breakdown panel)',
      'Visual Pass Base': 'Inspection Engine — Feature breakdown panel',
      'Holes to Inspect':
        'Inspection Engine — sampled hole count (Feature breakdown panel)',
      'Hole Check Time': 'Inspection Engine — Feature breakdown panel',
      'Bends to Inspect':
        'Inspection Engine — sampled bend count (Feature breakdown panel)',
      'Bend Check Time': 'Inspection Engine — Feature breakdown panel',
      'Threads to Inspect':
        'Inspection Engine — sampled thread count (Feature breakdown panel)',
      'Thread Gauge Time': 'Inspection Engine — Feature breakdown panel',
      'Has Thickness Check': 'Inspection Engine — Feature breakdown panel',
      'Thickness Check Time': 'Inspection Engine — Feature breakdown panel',
      'Has Dimension Check': 'Inspection Engine — Feature breakdown panel',
      'Dimension Check Time': 'Inspection Engine — Feature breakdown panel',
      ...(() => {
        const pemRows = Array.isArray(editData?.featureBreakdown)
          ? (
              editData.featureBreakdown as {
                name: string;
                timeSec: number;
                featureType: string;
                count: number;
              }[]
            ).filter((f) => f.featureType === 'pem_insertion')
          : [];
        if (pemRows.length === 0) return {};
        const single =
          pemRows.length === 1 && pemRows[0]
            ? `sm_lookup_pem_hardware — ${pemRows[0].name}`
            : `sm_lookup_pem_hardware — weighted average across ${pemRows.length} matched hardware specs (${pemRows.map((r) => r.name).join('; ')})`;
        return {
          'Insertion Cycle Time': single,
          'No Of Insertions':
            'CAD feature extraction — total matched PEM hole count (Feature breakdown panel)',
        };
      })(),
    };

    const newInputs: Record<string, any> = { ...calculatorInputsRef.current };
    const newProvenance: Record<string, string> = {
      ...calculatorInputProvenanceRef.current,
    };

    selectedCalculator.fields
      ?.filter((field: CalculatorField) => field.fieldType !== 'calculated')
      .forEach((field: CalculatorField) => {
        const fieldName = field.fieldName;
        const displayName = field.displayLabel;

        const bomValue = bomFieldMapping[fieldName] || bomFieldMapping[displayName];

        if (bomValue !== undefined && bomValue !== null && bomValue !== '') {
          newInputs[fieldName] =
            field.fieldType === 'select' || field.fieldType === 'text'
              ? String(bomValue)
              : typeof bomValue === 'number'
                ? bomValue
                : parseFloat(bomValue) || 0;
          newProvenance[fieldName] =
            bomFieldProvenance[fieldName] ||
            bomFieldProvenance[displayName] ||
            'CAD/BOM part data';
        } else if (
          newInputs[fieldName] === undefined &&
          field.defaultValue !== undefined &&
          field.defaultValue !== null &&
          field.defaultValue !== ''
        ) {
          newInputs[fieldName] =
            field.fieldType === 'select' || field.fieldType === 'text'
              ? field.defaultValue
              : parseFloat(field.defaultValue) || 0;
          newProvenance[fieldName] = `Calculator's own default value`;
        }
      });

    const engineSeed =
      engineSeedRef.current?.calculatorId === selectedCalculatorId
        ? engineSeedRef.current
        : (engineSeedsRef.current[selectedCalculatorId] ?? null);
    if (engineSeed) {
      for (const [fieldName, value] of Object.entries(engineSeed.inputs)) {
        if (isMachineDependentField(fieldName)) continue;
        newInputs[fieldName] = value;
        newProvenance[fieldName] =
          engineSeed.provenance[fieldName] ?? 'Cost engine input for this part';
      }
      if (Object.keys(engineSeed.lookupMatches ?? {}).length > 0) {
        setCalculatorMatchedRowKeys((prev) => ({
          ...prev,
          ...Object.fromEntries(
            Object.entries(engineSeed.lookupMatches).map(([f, m]) => [f, m.row]),
          ),
        }));
      }
    }

    setCalculatorInputs(newInputs);
    setCalculatorInputProvenance(newProvenance);
    setCalculatorInputGaps({});

    const isBlank = (v: any) => v === undefined || v === null || v === '';
    const cuttingSpeedField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Cutting Speed',
    );
    const pierceTimeField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Piercing Time Per Start',
    );
    const needsCuttingSpeed = cuttingSpeedField && isBlank(newInputs['Cutting Speed']);
    const needsPierceTime =
      pierceTimeField && isBlank(newInputs['Piercing Time Per Start']);
    if (needsCuttingSpeed || needsPierceTime) {
      const grade = bomItemData.materialGrade || bomItemData.material;
      const thickness = bomItemData.sheetThicknessMm;

      if (selectedMachineClass === 'waterjet') {
        if (grade && thickness > 0) {
          try {
            const lookup = await calculatorsApi.sheetMetalLookup('waterjet_cut', {
              material: normaliseLaserMaterial(grade),
              thickness_mm: thickness,
            });
            const pierceTimeSec = (lookup as any)?.row?.pierceTimeSec;
            const pierceTimeMin =
              typeof pierceTimeSec === 'number' ? pierceTimeSec / 60 : null;
            const matchedThickness = (lookup as any)?.row?.thicknessMm;
            const nearestNote =
              matchedThickness != null && Number(matchedThickness) !== thickness
                ? ` (nearest seeded row: ${matchedThickness}mm — table is stepped, not every thickness is seeded verbatim)`
                : '';
            const rowSourceNote = `sm_lookup_waterjet_cut — ${normaliseLaserMaterial(grade)}, ${thickness}mm sheet${nearestNote}`;
            setCalculatorInputs((prev) => ({
              ...prev,
              ...(needsCuttingSpeed &&
              isBlank(prev['Cutting Speed']) &&
              typeof lookup?.value === 'number'
                ? { 'Cutting Speed': lookup.value }
                : {}),
              ...(needsPierceTime &&
              isBlank(prev['Piercing Time Per Start']) &&
              typeof pierceTimeMin === 'number'
                ? { 'Piercing Time Per Start': pierceTimeMin }
                : {}),
            }));
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              ...(needsCuttingSpeed && typeof lookup?.value === 'number'
                ? { 'Cutting Speed': rowSourceNote }
                : {}),
              ...(needsPierceTime && typeof pierceTimeMin === 'number'
                ? { 'Piercing Time Per Start': rowSourceNote }
                : {}),
            }));
            const rowCols = extractRowColumns((lookup as any)?.row);
            if (rowCols) {
              setCalculatorMatchedRowKeys((prev) => ({
                ...prev,
                ...(needsCuttingSpeed && typeof lookup?.value === 'number'
                  ? { 'Cutting Speed': rowCols }
                  : {}),
                ...(needsPierceTime && typeof pierceTimeMin === 'number'
                  ? { 'Piercing Time Per Start': rowCols }
                  : {}),
              }));
            }
          } catch {
            // No match / lookup failed — leave these fields blank for the
            // engineer to fill in manually rather than guessing a number.
          }
        }
      } else {
        const parseWattageField = (raw: unknown): number | null => {
          if (typeof raw === 'number' && raw > 0) return raw;
          if (typeof raw !== 'string') return null;
          const kw = /(\d+(?:\.\d+)?)\s*k\s*w/i.exec(raw);
          if (kw?.[1]) return parseFloat(kw[1]) * 1000;
          const w = /(\d+(?:\.\d+)?)/.exec(raw);
          return w?.[1] ? parseFloat(w[1]) : null;
        };
        const laserPowerW =
          typeof selectedMHR?.powerKw === 'number' && selectedMHR.powerKw > 0
            ? selectedMHR.powerKw * 1000
            : parseWattageField(newInputs['Laser Machine Power']);

        if (grade && thickness > 0 && laserPowerW) {
          try {
            const lookup = await calculatorsApi.sheetMetalLookup('laser_cut', {
              material: normaliseLaserMaterial(grade),
              thickness_mm: thickness,
              laser_power_w: laserPowerW,
              machine_class: selectedMachineClass,
            });
            const pierceTimeMin = (lookup as any)?.row?.pierceTimeMin;
            const matchedThickness = (lookup as any)?.row?.thicknessMm;
            const matchedPowerW = (lookup as any)?.row?.laserPowerW;
            const nearestNote =
              (matchedThickness != null && Number(matchedThickness) !== thickness) ||
              (matchedPowerW != null && Number(matchedPowerW) !== laserPowerW)
                ? ` (nearest seeded row: ${matchedThickness}mm @ ${matchedPowerW}W — table is stepped, not every thickness/power combo is seeded verbatim)`
                : '';
            const rowSourceNote = `sm_lookup_laser_cut — ${normaliseLaserMaterial(grade)}, ${thickness}mm sheet, ${selectedMHR?.machineName || 'selected machine'} (${laserPowerW}W)${nearestNote}`;
            setCalculatorInputs((prev) => ({
              ...prev,
              ...(needsCuttingSpeed &&
              isBlank(prev['Cutting Speed']) &&
              typeof lookup?.value === 'number'
                ? { 'Cutting Speed': lookup.value }
                : {}),
              ...(needsPierceTime &&
              isBlank(prev['Piercing Time Per Start']) &&
              typeof pierceTimeMin === 'number'
                ? { 'Piercing Time Per Start': pierceTimeMin }
                : {}),
            }));
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              ...(needsCuttingSpeed && typeof lookup?.value === 'number'
                ? { 'Cutting Speed': rowSourceNote }
                : {}),
              ...(needsPierceTime && typeof pierceTimeMin === 'number'
                ? { 'Piercing Time Per Start': rowSourceNote }
                : {}),
            }));
            const rowCols = extractRowColumns((lookup as any)?.row);
            if (rowCols) {
              setCalculatorMatchedRowKeys((prev) => ({
                ...prev,
                ...(needsCuttingSpeed && typeof lookup?.value === 'number'
                  ? { 'Cutting Speed': rowCols }
                  : {}),
                ...(needsPierceTime && typeof pierceTimeMin === 'number'
                  ? { 'Piercing Time Per Start': rowCols }
                  : {}),
              }));
            }
          } catch {
            // No match / lookup failed — leave these fields blank for the
            // engineer to fill in manually rather than guessing a number.
          }
        }
      }
    }

    if (selectedMachineClass === 'roll_forming') {
      const lineSpeedField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'Line Speed',
      );
      const rollSetupField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'Setup Time',
      );
      if (
        (lineSpeedField && isBlank(newInputs['Line Speed'])) ||
        (rollSetupField && isBlank(newInputs['Setup Time']))
      ) {
        try {
          const lookup = await calculatorsApi.sheetMetalLookup('roll_forming', {});
          if (
            lineSpeedField &&
            isBlank(newInputs['Line Speed']) &&
            typeof lookup?.value === 'number'
          ) {
            setCalculatorInputs((prev) =>
              isBlank(prev['Line Speed'])
                ? { ...prev, 'Line Speed': lookup.value }
                : prev,
            );
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              'Line Speed': 'sm_lookup_roll_forming — achievable shop-floor line speed',
            }));
          }
          if (
            rollSetupField &&
            isBlank(newInputs['Setup Time']) &&
            typeof lookup?.setupTimeMin === 'number'
          ) {
            setCalculatorInputs((prev) =>
              isBlank(prev['Setup Time'])
                ? { ...prev, 'Setup Time': lookup.setupTimeMin }
                : prev,
            );
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              'Setup Time': 'sm_lookup_roll_forming — roll-tooling changeover time',
            }));
          }
        } catch {
          // No data / lookup failed — leave blank for manual entry.
        }
      }
    }

    const sheetLoadingField = selectedCalculator.fields?.find(
      (f: CalculatorField) =>
        f.fieldName === 'Sheet Loading Time' ||
        f.fieldName === 'Total Coil Loading Time' ||
        f.fieldName === 'Total Sheet Loading Unloading (min)',
    );
    if (sheetLoadingField && isBlank(newInputs[sheetLoadingField.fieldName])) {
      const weightKg = Number(bomItemData.weight || 0);
      if (weightKg > 0) {
        try {
          const lookup = await calculatorsApi.sheetMetalLookup('handling_time', {
            weight_kg: weightKg,
          });
          if (typeof lookup?.value === 'number') {
            setCalculatorInputs((prev) =>
              isBlank(prev[sheetLoadingField.fieldName])
                ? { ...prev, [sheetLoadingField.fieldName]: lookup.value }
                : prev,
            );
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              [sheetLoadingField.fieldName]: `sm_lookup_handling_time — part weight ${weightKg}kg`,
            }));
          }
        } catch {
          // No match / lookup failed — leave blank for manual entry.
        }
      }
    }

    const samplingField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Sampling Rate',
    );
    if (samplingField && isBlank(newInputs['Sampling Rate'])) {
      const lotSize = Number(newInputs['Lot Size'] || batchSize || 0);
      if (lotSize > 0) {
        try {
          const lookup = await calculatorsApi.sheetMetalLookup('sampling_plan', {
            batch_size: lotSize,
            complexity_level: 1,
          });
          if (typeof lookup?.value === 'number') {
            setCalculatorInputs((prev) =>
              isBlank(prev['Sampling Rate'])
                ? { ...prev, 'Sampling Rate': lookup.value }
                : prev,
            );
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              'Sampling Rate': `sm_lookup_sampling_plan — lot size ${lotSize}, Level I (default, no complexity field on this calculator)`,
            }));
          }
        } catch {
          // No match / lookup failed — leave blank for manual entry.
        }
      }
    }

    if (selectedCalculatorId === tappingCalculatorId) {
      const thread = (
        bomItemData.drawingIntelligence?.threads as
          { size: string; pitch: number; count?: number }[] | undefined
      )?.[0];
      const nominalDia = thread?.size
        ? parseFloat(thread.size.replace(/[^0-9.]/g, ''))
        : null;

      const tapLengthField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'Length',
      );
      if (
        tapLengthField &&
        isBlank(newInputs.Length) &&
        bomItemData.sheetThicknessMm > 0
      ) {
        setCalculatorInputs((prev) =>
          isBlank(prev.Length) ? { ...prev, Length: bomItemData.sheetThicknessMm } : prev,
        );
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          Length: 'BOM sheet thickness (tap engagement depth)',
        }));
      }

      const tapDiaField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'Tap Diameter',
      );
      if (tapDiaField && isBlank(newInputs['Tap Diameter']) && nominalDia) {
        setCalculatorInputs((prev) =>
          isBlank(prev['Tap Diameter']) ? { ...prev, 'Tap Diameter': nominalDia } : prev,
        );
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          'Tap Diameter': `Nominal major diameter of "${thread!.size}" thread (drawing callout)`,
        }));
      }

      const feedField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'Feed per Rev',
      );
      if (feedField && isBlank(newInputs['Feed per Rev']) && thread?.pitch) {
        setCalculatorInputs((prev) =>
          isBlank(prev['Feed per Rev'])
            ? { ...prev, 'Feed per Rev': thread.pitch }
            : prev,
        );
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          'Feed per Rev': `Thread pitch (drawing callout) — feed/rev = pitch for rigid tapping`,
        }));
      }

      const cuttingSpeedField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'Cutting Speed',
      );
      if (cuttingSpeedField && isBlank(newInputs['Cutting Speed'])) {
        const gradeText = (bomItemData.materialGrade || bomItemData.material || '')
          .toString()
          .toUpperCase();
        let materialFamily: 'aluminum' | 'stainless' | 'carbon_steel' | 'unknown' =
          'unknown';
        if (
          /ALUMIN|(^|[^A-Z0-9])(AA\s?\d{4}|AL)([^A-Z]|$)|6061|6063|5052|5754|7075|2024|\bT6\b/.test(
            gradeText,
          )
        ) {
          materialFamily = 'aluminum';
        } else if (/STAINLESS|(^|[^A-Z])SS([^A-Z]|$)|304|316|430|17-4/.test(gradeText)) {
          materialFamily = 'stainless';
        } else if (
          /MILD|EN\s?8|S235|S355|HR\b|CR[1-5]\b|CRCA|IS\s?2062|DC01|E250|E350|\bMS\b|SECC|SPCC|SGCC|SPHC|SPCE/.test(
            gradeText,
          )
        ) {
          materialFamily = 'carbon_steel';
        }
        const tapSpeedByFamily: Record<string, number> = {
          carbon_steel: 10,
          stainless: 4.5,
          aluminum: 25,
          unknown: 10,
        };
        const tapSpeedSourceByFamily: Record<string, string> = {
          carbon_steel:
            'Mild/carbon steel HSS tapping reference (~10 m/min) — Viking/Norseman Drill & Tool + Slugger Tools tap-speed charts',
          stainless:
            'Stainless (300-series) HSS tapping reference (~4.5 m/min) — Viking/Norseman Drill & Tool + Slugger Tools tap-speed charts',
          aluminum:
            'Aluminum (wrought) HSS tapping reference (~25 m/min) — Viking/Norseman Drill & Tool + Slugger Tools tap-speed charts',
          unknown:
            'Material not identified — defaulting to mild-steel HSS tapping reference (~10 m/min); same fallback the cost engine uses',
        };
        const speed = tapSpeedByFamily[materialFamily] ?? tapSpeedByFamily.unknown!;
        const speedSource =
          tapSpeedSourceByFamily[materialFamily] ?? tapSpeedSourceByFamily.unknown!;
        setCalculatorInputs((prev) =>
          isBlank(prev['Cutting Speed']) ? { ...prev, 'Cutting Speed': speed } : prev,
        );
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          'Cutting Speed': speedSource,
        }));
      }

      const noOfUsesField = selectedCalculator.fields?.find(
        (f: CalculatorField) => f.fieldName === 'No of Uses',
      );
      if (noOfUsesField && thread?.count && Number(newInputs['No of Uses']) === 1) {
        setCalculatorInputs((prev) =>
          Number(prev['No of Uses']) === 1
            ? { ...prev, 'No of Uses': thread.count }
            : prev,
        );
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          'No of Uses': `Thread callout count (${thread.count ?? '?'} × "${thread.size ?? '?'}" holes on drawing)`,
        }));
      }
    }

    const toolLoadingField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Tool Loading Time',
    );
    if (
      toolLoadingField &&
      isBlank(newInputs['Tool Loading Time']) &&
      bomItemData.bendCount > 0 &&
      selectedCalculatorId === bendingCalculatorId
    ) {
      const bendLengthMm = Math.max(
        bomItemData.maxLength || 0,
        bomItemData.maxWidth || 0,
      );
      if (bendLengthMm > 0) {
        try {
          const lookup = await calculatorsApi.sheetMetalLookup('tool_setup', {
            setup_type: 'brake',
            key_value: bendLengthMm,
          });
          if (typeof lookup?.value === 'number') {
            setCalculatorInputs((prev) =>
              isBlank(prev['Tool Loading Time'])
                ? { ...prev, 'Tool Loading Time': lookup.value }
                : prev,
            );
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              'Tool Loading Time': `sm_lookup_tool_setup (press brake) — tool/bend length ${bendLengthMm}mm`,
            }));
          }
        } catch {
          // No match / lookup failed — leave blank for manual entry.
        }
      }
    }

    const machineNameField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Machine Name',
    );
    if (
      machineNameField &&
      isBlank(newInputs['Machine Name']) &&
      selectedMHR?.machineName
    ) {
      setCalculatorInputs((prev) => ({
        ...prev,
        'Machine Name': selectedMHR.machineName,
      }));
      setCalculatorInputProvenance((prev) => ({
        ...prev,
        'Machine Name':
          'Currently selected machine for this process (Resources & Location above)',
      }));
    }
    const selectedTonnageField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Selected Tonnage',
    );
    if (selectedTonnageField && isBlank(newInputs['Selected Tonnage'])) {
      const tonnage =
        selectedMHR?.maxTonnage ?? parseTonnageFromMachineName(selectedMHR?.machineName);
      if (tonnage) {
        setCalculatorInputs((prev) => ({ ...prev, 'Selected Tonnage': tonnage }));
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          'Selected Tonnage': selectedMHR?.maxTonnage
            ? `Rated capacity of "${selectedMHR.machineName ?? 'selected machine'}" (Resources & Location above)`
            : `Parsed from selected machine name "${selectedMHR?.machineName}"`,
        }));
      }
    }

    const laserMachinePowerField = selectedCalculator.fields?.find(
      (f: CalculatorField) => f.fieldName === 'Laser Machine Power',
    );
    if (laserMachinePowerField && isBlank(newInputs['Laser Machine Power'])) {
      const powerKw = selectedMHR?.powerKw;
      if (typeof powerKw === 'number' && powerKw > 0) {
        const powerW = powerKw * 1000;
        setCalculatorInputs((prev) =>
          isBlank(prev['Laser Machine Power'])
            ? { ...prev, 'Laser Machine Power': `${powerW} W` }
            : prev,
        );
        setCalculatorInputProvenance((prev) => ({
          ...prev,
          'Laser Machine Power': `Verified machine capability: "${selectedMHR?.machineName ?? 'selected machine'}" (Resources & Location above)`,
        }));
      }
    }

    const strokeField = selectedCalculator.fields?.find(
      (f: CalculatorField) =>
        f.dataSource === SM_LOOKUP_DATA_SOURCE && f.sourceField === 'manual_stroke',
    );
    if (strokeField && isBlank(calculatorInputsRef.current[strokeField.fieldName])) {
      const thickness = Number(newInputs.Thickness);
      const tonnage = Number(
        selectedMHR?.maxTonnage ?? parseTonnageFromMachineName(selectedMHR?.machineName),
      );
      if (thickness > 0 && tonnage > 0) {
        try {
          const stroke = await lookupManualStroke(
            thickness,
            tonnage,
            strokeComplexity(newInputs),
          );
          if (stroke) {
            setCalculatorInputs((prev) =>
              isBlank(prev[strokeField.fieldName])
                ? { ...prev, [strokeField.fieldName]: stroke.value }
                : prev,
            );
            setCalculatorInputProvenance((prev) => ({
              ...prev,
              [strokeField.fieldName]: stroke.provenance,
            }));
            if (stroke.matchedRows)
              setCalculatorMatchedRowKeys((prev) => ({
                ...prev,
                [strokeField.fieldName]: stroke.matchedRows!,
              }));
          }
        } catch {
          // No match / lookup failed — Execute reports the gap.
        }
      }
    }

    setAutoRunPending(true);
  };

  const [autoRunPending, setAutoRunPending] = useState(false);
  useEffect(() => {
    if (!autoRunPending || !selectedCalculatorId) return;
    setAutoRunPending(false);
    const calculatorId = selectedCalculatorId;
    calculatorsApi
      .execute({ calculatorId, inputValues: calculatorInputs })
      .then((r: any) => {
        if (r?.success && selectedCalculatorIdRef.current === calculatorId)
          setCalculatorResults(r.results);
      })
      .catch(() => {
        // Silent by design: an incomplete calculator just shows no results;
        // Execute reports the full error.
      });
  }, [autoRunPending, calculatorInputs, selectedCalculatorId]);

  const loadedMHRId = selectedMHR ? String(selectedMHR.id) : '';
  const lastMHRIdRef = useRef(loadedMHRId);
  useEffect(() => {
    if (!loadedMHRId) return;
    const previous = lastMHRIdRef.current;
    if (previous === loadedMHRId) return;
    lastMHRIdRef.current = loadedMHRId;
    if (!selectedCalculator || !bomItemData) return;
    if (machiningCalculatorIds.has(selectedCalculatorId)) return;
    if (!previous) {
      void autoPopulateFromBOM();
      return;
    }
    const keep = (rec: Record<string, any>) =>
      Object.fromEntries(
        Object.entries(rec).filter(([f]) => !isMachineDependentField(f)),
      );
    calculatorInputsRef.current = keep(calculatorInputsRef.current);
    calculatorInputProvenanceRef.current = keep(calculatorInputProvenanceRef.current);
    setCalculatorInputs((prev) => keep(prev));
    setCalculatorInputProvenance((prev) => keep(prev));
    setCalculatorMatchedRowKeys((prev) => keep(prev));
    setCalculatorResults(null);
    void autoPopulateFromBOM();
  }, [loadedMHRId]);

  useEffect(() => {
    if (selectedCalculator && bomItemData) {
      void autoPopulateFromBOM();
    }
  }, [selectedCalculator?.id, bomItemData?.id, calculatorTarget]);

  useEffect(() => {
    if (open && selectedCalculatorId && bomItemData) {
      setTimeout(() => {
        void autoPopulateFromBOM();
      }, 100);
    }
  }, [open, selectedCalculatorId, bomItemData?.id]);

  useEffect(() => {
    if (showLookupTable && matchedCurrentRowRef.current) {
      matchedCurrentRowRef.current.scrollIntoView({ block: 'center' });
    }
  }, [showLookupTable, lookupTableData]);

  const handleFieldChange = useCallback((fieldName: string, value: string | number) => {
    setCalculatorInputs((prev) => ({ ...prev, [fieldName]: value }));
  }, []);
  const onMachiningKeyEditedRef = useRef<(fieldName: string) => void>(() => {});
  const handleFieldBlur = useCallback((fieldName: string) => {
    onMachiningKeyEditedRef.current(fieldName);
  }, []);
  const viewLookupRef = useRef<(field: CalculatorField) => Promise<void>>(async () => {});
  const handleViewLookup = useCallback((field: CalculatorField) => {
    void viewLookupRef.current(field);
  }, []);
  const sourceRefFor = (fieldName: string): SourceRef | undefined => {
    if (isMachineDependentField(fieldName)) return undefined;
    if (fieldName in calculatorInputRefs)
      return calculatorInputRefs[fieldName] ?? undefined;
    const seed =
      engineSeedRef.current?.calculatorId === selectedCalculatorId
        ? engineSeedRef.current
        : (engineSeedsRef.current[selectedCalculatorId] ?? null);
    return seed?.refs[fieldName];
  };

  const handleViewLookupTable = async (field: CalculatorField) => {
    setSelectedLookupField(field);

    try {
      const { processesApi } = await import('@/lib/api/processes');

      const ref = sourceRefFor(field.fieldName) ?? machinePickRef(field.fieldName);
      const pickMachine =
        ref?.kind === 'machine' && machiningMachineFieldsRef.current.has(field.fieldName);
      if (ref && opensTable(ref)) {
        const current = calculatorInputs[field.fieldName];
        let panel: SourcePanel;
        if (ref.kind === 'variable')
          panel = variablePanel(
            ref,
            (await processesApi.getDomainVariables(ref.domain)).variables,
          );
        else if (ref.kind === 'lookup')
          panel = lookupPanel(
            ref,
            await processesApi.getReferenceLookup(ref.domain, ref.table),
            current,
          );
        else if (ref.kind === 'machine')
          panel = recordPanel(
            await processesApi.getRecordSourceTable('machine', ref.machineId, ref.column),
          );
        else if (ref.kind === 'material')
          panel = recordPanel(
            await processesApi.getRecordSourceTable(
              'material',
              ref.materialId,
              ref.column,
            ),
          );
        else if (ref.kind === 'calculation') panel = calculationPanel(ref);
        else if (ref.kind === 'smTable')
          panel = smTablePanel(
            ref,
            await fetchSheetMetalTable(processesApi, ref.table),
            current,
          );
        else if (ref.kind === 'calculatorField') panel = calculatorFieldPanel(ref);
        else if (ref.kind === 'costingInput')
          panel = costingInputPanel(
            ref,
            (
              bomItemData as
                { resolvedCostingInputs?: ResolvedCostingInputsLike } | undefined
            )?.resolvedCostingInputs,
            current,
          );
        else return;
        setLookupTableData({
          fieldName: field.fieldName,
          fieldLabel: field.displayLabel || field.fieldName,
          tableId: null,
          pickMachine,
          ...panel,
        });
        setShowLookupTable(true);
        return;
      }

      if (field.dataSource === MACHINING_LOOKUP_DATA_SOURCE && field.sourceTable) {
        const table = await processesApi.getMachiningLookupTableByName(
          field.sourceTable,
          field.sourceField,
        );
        const rows = (table.rows ?? []) as any[];
        const recorded = calculatorMatchedRowKeys[field.fieldName] ?? null;
        const current = Number(calculatorInputs[field.fieldName]);
        const sourceField = field.sourceField;
        const valueMatch =
          sourceField && Number.isFinite(current)
            ? rows.find((r) => Math.abs(Number(r[sourceField]) - current) < 1e-6)
            : null;
        setLookupTableData({
          fieldName: field.fieldName,
          fieldLabel: field.displayLabel || field.fieldName,
          tableName: table.tableName,
          tableId: table.id,
          column_definitions: table.columnDefinitions || [],
          rows,
          matchedRowKeys:
            recorded ??
            (valueMatch && field.sourceField
              ? { [field.sourceField]: valueMatch[field.sourceField] }
              : null),
        });
        setShowLookupTable(true);
        return;
      }

      if (isTurretReferenceField(field.fieldName, selectedMachineClass)) {
        const machineName = selectedMHR?.machineName;
        let table: any;
        let matchedRowKeys: Record<string, unknown> | null = machineName
          ? { machine_name: machineName }
          : null;
        const outputColumn: string | undefined = TURRET_FIELD_COLUMN[field.fieldName];
        if (field.fieldName === STROKE_RATE_FACTOR_FIELD) {
          const [factors, machines] = await Promise.all([
            processesApi.getStrokeRateFactorTable(),
            processesApi.getTurretMachinesTable(),
          ]);
          table = factors;
          const tonnage = Number(
            columnValue(
              ((machines.rows ?? []) as any[]).find(
                (r) => columnValue(r, 'machine_name') === machineName,
              ),
              'machine_tonnage_t',
            ),
          );
          const tonnageOf = (r: any) => Number(columnValue(r, 'tonnage_t'));
          const nearest = Number.isFinite(tonnage)
            ? ((factors.rows ?? []) as any[]).reduce<any>(
                (best, r) =>
                  best == null ||
                  Math.abs(tonnageOf(r) - tonnage) < Math.abs(tonnageOf(best) - tonnage)
                    ? r
                    : best,
                null,
              )
            : null;
          matchedRowKeys = nearest ? { tonnage_t: tonnageOf(nearest) } : null;
        } else {
          table = await processesApi.getTurretMachinesTable();
        }
        setLookupTableData({
          fieldName: field.fieldName,
          fieldLabel: field.displayLabel || field.fieldName,
          tableName: table.tableName,
          tableId: table.id,
          column_definitions: withOutputColumnLast(
            table.columnDefinitions || [],
            outputColumn,
          ),
          rows: table.rows ?? [],
          matchedRowKeys,
        });
        setShowLookupTable(true);
        return;
      }

      if (isWaterjetReferenceField(field.fieldName, selectedMachineClass)) {
        const table = await processesApi.getWaterjetMachinesTable();
        setLookupTableData({
          fieldName: field.fieldName,
          fieldLabel: field.displayLabel || field.fieldName,
          tableName: table.tableName,
          tableId: table.id,
          column_definitions: withOutputColumnLast(
            table.columnDefinitions || [],
            'nozzle_delay_s',
          ),
          rows: table.rows ?? [],
          matchedRowKeys: selectedMHR?.machineName
            ? { machine_name: selectedMHR.machineName }
            : null,
        });
        setShowLookupTable(true);
        return;
      }

      if (
        field.fieldName === DESLAG_ALLOWANCE_FIELD &&
        selectedMachineClass === 'deburring'
      ) {
        const table = await processesApi.getDeslagAllowanceTable();
        setLookupTableData({
          fieldName: field.fieldName,
          fieldLabel: field.displayLabel || field.fieldName,
          tableName: table.tableName,
          tableId: table.id,
          column_definitions: table.columnDefinitions || [],
          rows: table.rows ?? [],
          matchedRowKeys: selectedMHR?.machineName
            ? { machine_name: selectedMHR.machineName }
            : null,
        });
        setShowLookupTable(true);
        return;
      }

      const smSourceField =
        field.dataSource === SM_LOOKUP_DATA_SOURCE ? field.sourceField : undefined;
      const isAdHoc = !smSourceField;
      const smLookupTableName = smSourceField
        ? `sm_lookup_${smSourceField}`
        : resolveAdHocLookupTableKey(field.fieldName, selectedMachineClass);
      if (smLookupTableName) {
        const table = await processesApi.getSmLookupTableByName(smLookupTableName);
        if (table) {
          const processedRows =
            table.rows?.map((row: any) => (row.rowData ? row.rowData : row)) || [];
          const adHocMatch = isAdHoc
            ? computeAdHocMatchedRow(
                smLookupTableName,
                field.fieldName,
                processedRows,
                calculatorInputs[field.fieldName],
                location,
              )
            : null;
          setLookupTableData({
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: table.tableName,
            tableId: table.id,
            column_definitions: table.columnDefinitions || [],
            rows: processedRows,
            matchedRowKeys:
              adHocMatch ?? calculatorMatchedRowKeys[field.fieldName] ?? null,
          });
          setShowLookupTable(true);
          return;
        }
      }

      if (field.sourceField) {
        let tableId = field.sourceField;
        if (field.sourceField.startsWith('from_')) {
          tableId = field.sourceField.replace('from_', '');
        }

        const table = await processesApi.getReferenceTable(tableId);
        if (table) {
          const processedRows =
            table.rows?.map((row: any) => (row.rowData ? row.rowData : row)) || [];
          setLookupTableData({
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: table.tableName,
            tableId: table.id,
            column_definitions: table.columnDefinitions || [],
            rows: processedRows,
          });
          setShowLookupTable(true);
          return;
        }
      }

      const processId: string | undefined =
        (selectedCalculator as any)?.associatedProcessId ||
        (selectedCalculator as any)?.processId;

      if (processId) {
        const tables = await processesApi.getReferenceTables(processId);
        const fieldLabel = (field.displayLabel || field.fieldName || '').toLowerCase();
        const fieldName = (field.fieldName || '').toLowerCase();

        let matched = tables.find((t: any) => {
          const tableName = (t.tableName || '').toLowerCase();

          if (tableName.includes(fieldLabel) || fieldLabel.includes(tableName))
            return true;
          if (tableName.includes(fieldName) || fieldName.includes(tableName)) return true;

          if (fieldName.includes('viscosity') && tableName.includes('viscosity'))
            return true;
          if (fieldName.includes('gross') && tableName.includes('weight')) return true;
          if (fieldName.includes('usage') && tableName.includes('weight')) return true;
          if (fieldName.includes('density') && tableName.includes('density')) return true;

          return false;
        });

        if (!matched && tables.length === 1) {
          matched = tables[0];
        }

        if (matched) {
          const processedRows =
            matched.rows?.map((row: any) => (row.rowData ? row.rowData : row)) || [];
          setLookupTableData({
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: matched.tableName,
            tableId: matched.id,
            column_definitions: matched.columnDefinitions || [],
            rows: processedRows,
          });
          setShowLookupTable(true);
          return;
        }
      }
    } catch (error) {}
  };
  viewLookupRef.current = handleViewLookupTable;
  onMachiningKeyEditedRef.current = onMachiningKeyEdited;

  useEffect(() => {
    if (!calculatorOpen) {
      setSelectedCalculatorId('');
      setCalculatorInputs({});
      setCalculatorInputProvenance({});
      setCalculatorInputRefs({});
      setCalculatorResults(null);
      setCalculatorError(null);
      setCalculatorTarget(null);
    }
  }, [calculatorOpen]);

  useEffect(() => {
    if (calculatorOpen) {
      document.body.classList.add('overflow-hidden');
    } else {
      document.body.classList.remove('overflow-hidden');
    }

    return () => {
      document.body.classList.remove('overflow-hidden');
    };
  }, [calculatorOpen]);

  useEffect(() => {
    if (!open) {
      setEditDataApplied(false);
      setSubmitError(null);
      return;
    }

    if (editData && open && !editDataApplied) {
      setEditDataApplied(true);
      setUserOverrodeMHR(false);
      setOpNbr(editData.opNbr || 0);
      setSelectedGroup(editData.processGroup || '');
      setSelectedCategory(editData.category || '');
      setSavedProcessRoute(editData.processRoute || '');
      setSavedOperation(editData.operation || '');
      setSelectedProcessCalculatorId(editData.processCalculatorId || '');

      const mhrId = editData.mhrId || editData.machineId || '';
      setSelectedMHRId(mhrId);

      setSetupManning(editData.setupManning || 1);
      setSetupTime(editData.setupTime || 0);
      setBatchSize(editData.batchSize || 1);
      setHeads(editData.heads || 1);
      setCycleTime(editData.cycleTime || 0);
      setPartsPerCycle(editData.partsPerCycle || 1);
      setScrap(editData.scrap || 0);
      setMachineValue(editData.machineValue ?? '');
      setOwnMachineRate(null);
      setOwnLabourRate(null);
      ownRatesReadFor.current = null;
      setFacilityId(editData.facilityId);
      setFacilityRateId(editData.facilityRateId);
      const seed: EngineCalculatorSeed | undefined = editData.engineCalculator;
      engineSeedRef.current = seed ?? null;
      engineSeedsRef.current = editData.engineCalculators ?? {};
      if (seed?.calculatorId) {
        setSelectedCalculatorId(seed.calculatorId);
        setUserOverrodeCalculator(true);
      }
      const savedCalculation = calculationOfRecord(editData as Partial<LineCalculation>);
      setCycleCalculation(savedCalculation);
      setLineCalculatorId(seed?.calculatorId ?? savedCalculation?.calculatorId ?? null);
      if (autoOpenCalculator) {
        setCalculatorTarget('cycleTime');
        setCalculatorOpen(true);
      }
    } else if (!editData && open) {
      engineSeedRef.current = null;
      engineSeedsRef.current = {};
      setCycleCalculation(null);
      setLineCalculatorId(null);
      setEditDataApplied(false);
      setOpNbr(getSuggestedOpNbr());
      setSelectedGroup('');
      setSelectedCategory('');
      setSavedProcessRoute('');
      setSavedOperation('');
      setSelectedProcessCalculatorId('');
      setSelectedMHRId('');
      setSetupManning('');
      setSetupTime('');
      setBatchSize('');
      setHeads('');
      setCycleTime('');
      setPartsPerCycle('');
      setScrap('');
      setMachineValue('');
      setOwnMachineRate(null);
      setOwnLabourRate(null);
      ownRatesReadFor.current = null;
      setFacilityId(undefined);
      setFacilityRateId(undefined);
      setUserOverrodeMHR(false);
    }
  }, [editData, open, autoOpenCalculator]);

  const referenceResource =
    !selectedMHR &&
    !savedMHRId &&
    editData?.machineName &&
    Number.isFinite(Number(editData?.machineRate)) &&
    Number(editData?.machineRate) >= 0
      ? { name: String(editData.machineName), rate: Number(editData.machineRate) }
      : null;
  const hrMachineRate = isNonMachineOperation
    ? 0
    : selectedMHR
      ? resolveMhrUsdRate(selectedMHR)
      : savedMHRRecord
        ? resolveMhrUsdRate(savedMHRRecord)
        : (referenceResource?.rate ?? 0);
  const lineOnlyLabourRate =
    !selectedMHR && Number(editData?.liveLabourRate) > 0
      ? Number(editData.liveLabourRate)
      : null;
  const lineOtherCostUsd =
    Number(editData?.otherCostPerPart) > 0 ? Number(editData.otherCostPerPart) : 0;
  const hrLabourRate = machineLabour ? machineLabour.rate : (lineOnlyLabourRate ?? 0);
  useEffect(() => {
    const saved = (editData ?? null) as {
      id?: string | number;
      isOverride?: boolean;
      machineRate?: number | null;
      laborRate?: number | null;
    } | null;
    const lineId = saved?.id != null ? String(saved.id) : null;
    if (
      !open ||
      !saved ||
      !lineId ||
      ownRatesReadFor.current === lineId ||
      !(hrMachineRate > 0 || hrLabourRate > 0)
    )
      return;
    ownRatesReadFor.current = lineId;
    if (saved.isOverride) {
      if (isOwnRate(saved.machineRate, hrMachineRate))
        setOwnMachineRate(Number(saved.machineRate));
      if (isOwnRate(saved.laborRate, hrLabourRate))
        setOwnLabourRate(Number(saved.laborRate));
    }
  }, [open, editData, hrMachineRate, hrLabourRate]);
  const effectiveMachineRate = isNonMachineOperation
    ? 0
    : (ownMachineRate ?? hrMachineRate);
  const effectiveLaborRate = ownLabourRate ?? hrLabourRate;

  const calculateProcessCost = useCalculateProcessCost();
  const [totalCost, setTotalCost] = useState(0);
  const [costPreviewError, setCostPreviewError] = useState<string | null>(null);

  const costPreviewInput = useMemo(() => {
    const cycleTimeNum = parseFloat(cycleTime as string) || 0;
    const batchSizeNum = parseFloat(batchSize as string) || 0;
    const partsPerCycleNum = parseFloat(partsPerCycle as string) || 0;
    const setupManningNum = parseFloat(setupManning as string) || 0;
    const setupTimeNum = parseFloat(setupTime as string) || 0;
    const headsNum = parseFloat(heads as string) || 0;
    const scrapNum = parseFloat(scrap as string) || 0;

    if (cycleTimeNum <= 0 || batchSizeNum <= 0 || partsPerCycleNum <= 0) return null;

    return {
      directRate: effectiveLaborRate,
      machineRate: effectiveMachineRate,
      setupManning: setupManningNum,
      setupTime: setupTimeNum,
      batchSize: batchSizeNum,
      heads: headsNum,
      cycleTime: cycleTimeNum,
      partsPerCycle: partsPerCycleNum,
      scrap: scrapNum,
    };
  }, [
    effectiveMachineRate,
    effectiveLaborRate,
    setupManning,
    setupTime,
    batchSize,
    heads,
    cycleTime,
    partsPerCycle,
    scrap,
  ]);

  const { debouncedValue: debouncedCostPreviewInput } = useDebounce(
    costPreviewInput,
    300,
  );

  useEffect(() => {
    if (!debouncedCostPreviewInput) {
      setTotalCost(0);
      return;
    }
    let cancelled = false;
    calculateProcessCost
      .mutateAsync(debouncedCostPreviewInput)
      .then((result) => {
        if (cancelled) return;
        setTotalCost(result?.totalCostPerPart ?? 0);
        setCostPreviewError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCostPreviewError(
          err instanceof Error ? err.message : 'Cost preview request failed',
        );
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedCostPreviewInput]);

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const toUUID = (id: string) => (id && UUID_RE.test(id) ? id : undefined);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const cycleTimeNum = parseFloat(cycleTime as string) || 0;
    const batchSizeNum = parseFloat(batchSize as string) || 0;
    const partsPerCycleNum = parseFloat(partsPerCycle as string) || 0;

    if (cycleTimeNum <= 0) {
      setSubmitError('Please enter a valid Cycle Time (greater than 0)');
      return;
    }
    if (batchSizeNum <= 0) {
      setSubmitError('Please enter a valid Batch Size (greater than 0)');
      return;
    }
    if (partsPerCycleNum <= 0) {
      setSubmitError('Please enter a valid Parts/Cycle (greater than 0)');
      return;
    }
    if (operationOptionsWithSaved.length > 0 && !selectedOperation) {
      setSubmitError('Please select an Operation (3) from the list for this category');
      return;
    }
    const identity = isNonMachineOperation
      ? {
          ok: true as const,
          processRoute: savedProcessRoute,
          operation: selectedOperation || savedOperation,
        }
      : lineIdentity;
    if (!identity.ok) {
      setSubmitError(identity.reason);
      return;
    }
    const unchangedSavedLine =
      !!editData &&
      editData.machineClass === selectedMachineClass &&
      editData.operation === identity.operation;
    const duplicate =
      isNonMachineOperation || unchangedSavedLine
        ? null
        : findDuplicateOperation(existingProcesses, {
            id: editData?.id ?? null,
            machineClass: selectedMachineClass,
            operation: identity.operation,
          });
    if (duplicate) {
      setSubmitError(
        `This part already has "${identity.operation}" on this machine class${duplicate.opNbr != null ? ` (operation ${duplicate.opNbr})` : ''}. Edit that line instead of adding it again.`,
      );
      return;
    }
    setSubmitError(null);

    onSubmit({
      id: editData?.id,
      opNbr,
      location,
      group: selectedGroup,
      category: selectedCategory,
      processRoute: identity.processRoute,
      operation: identity.operation,
      processCalculatorId: selectedProcessCalculatorId,
      mhrId: toUUID(selectedMHRId),
      benchmarkMhrId: null,
      lhrId: null,
      benchmarkLhrId: null,
      machineName: selectedMHR?.machineName || '',
      shiftPatternHoursPerDay: shiftPatternHoursPerDayFromMachine,
      processRouteName: savedProcessRoute || '',
      machineRate: effectiveMachineRate,
      laborRate: effectiveLaborRate,
      setupManning: parseFloat(setupManning as string) || 0,
      setupTime: parseFloat(setupTime as string) || 0,
      batchSize: parseFloat(batchSize as string) || 0,
      heads: parseFloat(heads as string) || 0,
      cycleTime: parseFloat(cycleTime as string) || 0,
      partsPerCycle: parseFloat(partsPerCycle as string) || 0,
      scrap: parseFloat(scrap as string) || 0,
      machineValue: parseFloat(machineValue as string) || 0,
      totalCost: totalCost + lineOtherCostUsd,
      facilityId,
      facilityRateId,
      calculation: cycleCalculation ?? NO_CALCULATION,
    });

    onOpenChange(false);
  };

  return (
    <>
      <Dialog
        open={open}
        modal={false}
        onOpenChange={(openState) => {
          if (!openState && calculatorOpen) {
            return;
          }
          onOpenChange(openState);
        }}
      >
        <DialogContent
          className="max-w-3xl max-h-[90vh] overflow-hidden"
          onInteractOutside={(e) => {
            e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-primary">
              {editData
                ? `Edit Process Cost${savedOperation || savedProcessRoute ? ` — ${savedOperation || savedProcessRoute}` : ''}`
                : 'Create Process Cost'}
            </DialogTitle>
            <DialogDescription>
              Configure process parameters, select resources, and calculate costs
              {/* Injection Molding (and Compression/Reaction Injection/Structural
                  Foam Molding) machines run several distinct cycle steps — Mold
                  Setup, Injection, Packing/Holding, Cooling, Ejection — as
                  separate saved rows on the SAME machine/category (unlike Sheet
                  Metal, where one machine category usually IS the operation).
                  The Process/Category picker below is scoped to the machine's
                  HR Rates classification only (it cannot select a specific
                  cycle step), so without this the title and this dialog gave
                  no prominent indication of WHICH step was being edited —
                  every one of those rows looked identical ("Plastic Molding /
                  Injection Molding") until you noticed the small read-only
                  note further down. */}
              {editData && (savedOperation || savedProcessRoute) && (
                <span className="block mt-1 text-xs">
                  Editing the real saved operation{' '}
                  <span className="font-medium">
                    {savedOperation || savedProcessRoute}
                  </span>{' '}
                  — Process/Category below describe the machine's HR Rates classification,
                  not this specific step.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[calc(90vh-120px)] overflow-y-auto">
            <form onSubmit={handleSubmit}>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>
                    Op Nbr{' '}
                    <span className="text-muted-foreground text-xs">
                      (Enter any number - table will sort by sequence)
                    </span>
                  </Label>
                  <Input
                    type="number"
                    step="1"
                    value={opNbr}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOpNbr(val === '' ? 0 : parseInt(val) || 0);
                    }}
                    placeholder="Enter operation number (e.g. 5, 10, 20, 100)"
                  />
                </div>

                {hasErrors && (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <p className="text-destructive font-semibold mb-2">
                      Error loading data
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Please check your connection and try again
                    </p>
                  </div>
                )}

                {!hasErrors &&
                  (isLoadingMHR || isLoadingCatalog || isLoadingCalculators) && (
                    <ListSkeleton rows={4} label="Loading data..." />
                  )}

                {!hasErrors &&
                  !isLoadingMHR &&
                  !isLoadingCatalog &&
                  !isLoadingCalculators && (
                    <>
                      <Card className="border-primary/50 bg-primary/5">
                        <CardHeader>
                          <CardTitle className="text-md">Process Selection</CardTitle>
                          <p className="text-xs text-muted-foreground">
                            Both fields come from your HR Rates database.
                          </p>
                        </CardHeader>
                        <CardContent className="space-y-4">
                          {editData && !editDataApplied && (
                            <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Loading process data…
                            </div>
                          )}

                          <>
                            <div className="space-y-2">
                              <Label className="font-semibold">1. Process</Label>
                              <Select
                                value={selectedGroup}
                                onValueChange={(value) => {
                                  setSelectedGroup(value);
                                  setSelectedCategory('');
                                  setSelectedProcessCalculatorId('');
                                }}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Select process" />
                                </SelectTrigger>
                                <SelectContent>
                                  {groupOptions.map((group) => (
                                    <SelectItem key={group} value={group}>
                                      {group}
                                      {notInCatalog(processGroups, group)
                                        ? ' — saved, not in HR Rates'
                                        : ''}
                                    </SelectItem>
                                  ))}
                                  {isLoadingMHR ? (
                                    <SelectItem
                                      key="loading"
                                      value="__loading__"
                                      disabled
                                    >
                                      Loading processes...
                                    </SelectItem>
                                  ) : (
                                    groupOptions.length === 0 && (
                                      <SelectItem
                                        key="no-groups"
                                        value="__none__"
                                        disabled
                                      >
                                        No processes available
                                      </SelectItem>
                                    )
                                  )}
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="space-y-2">
                              <Label className="font-semibold">
                                2. Category
                                {!selectedGroup && (
                                  <span className="text-muted-foreground text-xs ml-2">
                                    (Select Process first)
                                  </span>
                                )}
                              </Label>
                              <Select
                                value={selectedCategory}
                                onValueChange={(value) => {
                                  setSelectedCategory(value);
                                  setOperationChoice(null);
                                  setSelectedProcessCalculatorId('');
                                }}
                                disabled={!selectedGroup}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Select category" />
                                </SelectTrigger>
                                <SelectContent>
                                  {categoryOptions.map((cat: string) => (
                                    <SelectItem key={cat} value={cat}>
                                      {cat}
                                      {notInCatalog(categories, cat)
                                        ? ' — saved, not in HR Rates'
                                        : ''}
                                    </SelectItem>
                                  ))}
                                  {isLoadingCategories ? (
                                    <SelectItem
                                      key="loading"
                                      value="__loading__"
                                      disabled
                                    >
                                      Loading categories...
                                    </SelectItem>
                                  ) : (
                                    categoryOptions.length === 0 && (
                                      <SelectItem
                                        key="no-categories"
                                        value="__none__"
                                        disabled
                                      >
                                        No categories for {selectedGroup}
                                      </SelectItem>
                                    )
                                  )}
                                </SelectContent>
                              </Select>
                              {catalogError && (
                                <p className="text-xs text-destructive">
                                  Error loading HR Rates:{' '}
                                  {(catalogError as Error).message || 'Unknown error'}
                                </p>
                              )}
                              {selectedGroup &&
                                !isLoadingCategories &&
                                !catalogError &&
                                categories.length === 0 && (
                                  <p className="text-xs text-warning">
                                    No machine categories on file for &quot;
                                    {selectedGroup}&quot;. Add machines for it in HR Rates
                                    first.
                                  </p>
                                )}
                              {selectedCategory && (
                                <p className="text-xs text-muted-foreground">
                                  Process and Category both read from HR Rates
                                  {selectedMachineClass ? (
                                    <>
                                      {' '}
                                      — this machine bills as class{' '}
                                      <span className="font-medium">
                                        {selectedMachineClass}
                                      </span>
                                    </>
                                  ) : null}
                                  .
                                </p>
                              )}
                              {!isNonMachineOperation &&
                                selectedMachineClass &&
                                (lineIdentity.ok ? (
                                  <p className="text-xs text-muted-foreground">
                                    Saves as route{' '}
                                    <span className="font-medium">
                                      {lineIdentity.processRoute}
                                    </span>{' '}
                                    / operation{' '}
                                    <span className="font-medium">
                                      {lineIdentity.operation}
                                    </span>
                                    {lineIdentity.source === 'catalog'
                                      ? ' (process catalog for this machine class)'
                                      : ' (saved on this line)'}
                                  </p>
                                ) : (
                                  <p className="text-xs text-warning">
                                    {lineIdentity.reason}
                                  </p>
                                ))}
                            </div>

                            {operationOptionsWithSaved.length > 0 ? (
                              <div className="space-y-2">
                                <Label className="font-semibold">
                                  3. Operation
                                  {!selectedCategory && (
                                    <span className="text-muted-foreground text-xs ml-2">
                                      (Select Category first)
                                    </span>
                                  )}
                                </Label>
                                <Select
                                  value={selectedOperation}
                                  onValueChange={setOperationChoice}
                                  disabled={
                                    !selectedCategory ||
                                    operationOptionsWithSaved.length === 0
                                  }
                                >
                                  <SelectTrigger>
                                    <SelectValue
                                      placeholder={
                                        operationOptionsWithSaved.length > 0
                                          ? 'Select operation'
                                          : 'No CAD-detected operations for this category'
                                      }
                                    />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {operationOptionsWithSaved.map((op) => (
                                      <SelectItem key={op.value} value={op.value}>
                                        {op.cycleTimeMin > 0
                                          ? `${op.label} · ${formatCycleMin(op.cycleTimeMin)}`
                                          : op.notOnPart
                                            ? `${op.label} · not on this part`
                                            : op.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                {(() => {
                                  const op = operationOptionsWithSaved.find(
                                    (o) => o.value === selectedOperation,
                                  );
                                  if (!op?.detail) return null;
                                  const shared = op.lineProcess !== op.value;
                                  return (
                                    <p className="text-xs text-muted-foreground">
                                      {shared
                                        ? `One ${op.lineProcess} shot performs every operation in this list; its cycle: ${op.detail}`
                                        : `Features costed on this line: ${op.detail}`}
                                    </p>
                                  );
                                })()}
                              </div>
                            ) : selectedCategory ? (
                              <p className="text-xs text-muted-foreground">
                                No CAD-detected operations for &quot;{selectedCategory}
                                &quot; on this part — the operation comes from the machine
                                class (shown above).
                              </p>
                            ) : null}
                          </>
                        </CardContent>
                      </Card>

                      <Card className="border-secondary/50">
                        <CardHeader>
                          <CardTitle className="text-md">Resources</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                          <div className="space-y-2">
                            <Label>Machine</Label>
                            {filteredMHR.length > 0 ? (
                              <>
                                <div className="flex flex-wrap items-center gap-2">
                                  <Select
                                    value={selectedMHRId}
                                    onValueChange={(v) => {
                                      setSelectedMHRId(v);
                                      setUserOverrodeMHR(true);
                                      setOwnMachineRate(null);
                                      setOwnLabourRate(null);
                                    }}
                                  >
                                    <SelectTrigger className="min-w-48 flex-1">
                                      <SelectValue placeholder="Select machine" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {filteredMHR.map((mhr) => (
                                        <SelectItem key={mhr.id} value={String(mhr.id)}>
                                          {mhr.machineName} - {currencySymbol}
                                          {(
                                            machineListRateUsd(mhr) * conversionRate
                                          ).toFixed(2)}
                                          /hr
                                          {mhr.location ? ` (${mhr.location})` : ''}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {!isNonMachineOperation && hrMachineRate > 0 && (
                                    <span className="shrink-0 text-sm">
                                      <ManualRateField
                                        name="machine rate"
                                        hrRateUsd={hrMachineRate}
                                        ownRateUsd={ownMachineRate}
                                        onChange={setOwnMachineRate}
                                        currencySymbol={currencySymbol}
                                        conversionRate={conversionRate}
                                      />
                                    </span>
                                  )}
                                </div>
                                {selectedMHR && (
                                  <p className="text-xs text-muted-foreground">
                                    Rate source: HR Rates — {mhrCategoryOf(selectedMHR)} ·{' '}
                                    {selectedMHR.machineName}
                                    {selectedMHR.location
                                      ? ` (${selectedMHR.location})`
                                      : ''}{' '}
                                    · MHR {currencySymbol}
                                    {(
                                      resolveMhrUsdRate(selectedMHR) * conversionRate
                                    ).toFixed(2)}
                                    /hr
                                  </p>
                                )}
                                {selectedMHR?.location &&
                                  location &&
                                  selectedMHR.location.toLowerCase() !==
                                    location.toLowerCase() && (
                                    <p className="text-xs text-warning">
                                      <Mark kind="warn" /> Cross-location manual selection
                                      — this machine is from {selectedMHR.location}, not
                                      the current Digital Factory ({location}).
                                    </p>
                                  )}
                                {referenceResource ? (
                                  <p className="text-xs text-muted-foreground">
                                    Costed on {referenceResource.name} at {currencySymbol}
                                    {(referenceResource.rate * conversionRate).toFixed(2)}
                                    /hr: the cost engine&apos;s reference resource, not a
                                    machine in HR Rates. Pick a machine above to use its
                                    rate instead.
                                  </p>
                                ) : (
                                  effectiveMachineRate <= 0 && (
                                    <p className="text-xs text-warning">
                                      <Mark kind="warn" /> No machine rate applied — cost
                                      cannot be calculated from machine time.
                                    </p>
                                  )
                                )}
                              </>
                            ) : isNonMachineOperation ? (
                              <p className="text-xs text-muted-foreground">
                                No machine hour rate applies — this is a raw-material /
                                logistics step, not a machine operation.
                              </p>
                            ) : processFullySelected ? (
                              <p className="text-xs text-destructive">
                                No machine in HR Rates for &quot;{selectedCategory}&quot;
                                {location ? ` in ${location}` : ''} — this line is not
                                costed. Add the machine to memory/ and seed it into HR
                                Rates.
                              </p>
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                Choose a Process and Category to list their HR Rates
                                machines.
                              </p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <Label>Machine / Equipment Value (optional)</Label>
                            <div className="flex gap-2">
                              <Input
                                type="number"
                                step="0.01"
                                min="0"
                                value={machineValue}
                                onChange={(e) => {
                                  setMachineValue(e.target.value);
                                }}
                                placeholder="Enter machine/equipment capital value"
                                className="flex-1"
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={() => {
                                  setCalculatorTarget('machineValue');
                                  setCalculatorOpen(true);
                                }}
                                title="Use Calculator"
                              >
                                <CalculatorIcon className="h-4 w-4" />
                              </Button>
                            </div>
                            <p className="text-[10px] text-muted-foreground">
                              This machine&apos;s capital/purchase value, for investment
                              reporting only — it does not affect this line&apos;s cost.
                              The applied hourly rate is the Machine selection above.
                            </p>
                          </div>

                          <div className="space-y-2">
                            <Label>Labour Rate</Label>
                            {machineLabour ? (
                              <>
                                <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                                  <span>
                                    {machineLabour.machineName ?? 'Selected machine'}
                                    {machineLabour.wageGrade
                                      ? ` · wage grade ${machineLabour.wageGrade}`
                                      : ''}
                                    {machineLabour.isBenchmark ? ' ★' : ''}
                                  </span>
                                  <ManualRateField
                                    name="labour rate"
                                    hrRateUsd={machineLabour.rate}
                                    ownRateUsd={ownLabourRate}
                                    onChange={setOwnLabourRate}
                                    currencySymbol={currencySymbol}
                                    conversionRate={conversionRate}
                                  />
                                </div>
                                <p className="text-xs text-muted-foreground">
                                  This machine&apos;s own labour rate from HR Rates
                                  {machineLabour.isBenchmark
                                    ? ' — ★ a benchmark value; enter this shop&rsquo;s real rate against the machine in HR Rates to override'
                                    : ''}
                                  .
                                </p>
                              </>
                            ) : lineOnlyLabourRate != null && !isNonMachineOperation ? (
                              <>
                                <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                                  <span>This line&apos;s labour</span>
                                  <ManualRateField
                                    name="labour rate"
                                    hrRateUsd={lineOnlyLabourRate}
                                    ownRateUsd={ownLabourRate}
                                    onChange={setOwnLabourRate}
                                    currencySymbol={currencySymbol}
                                    conversionRate={conversionRate}
                                  />
                                </div>
                                <p className="text-xs text-muted-foreground">
                                  The labour rate the cost engine used for this line. It
                                  has no machine rate; pick a machine above to use that
                                  machine&apos;s own labour rate instead.
                                </p>
                              </>
                            ) : isNonMachineOperation ? (
                              <p className="text-xs text-muted-foreground">
                                No labour rate applies — this is a raw-material /
                                logistics step, not a machine operation.
                              </p>
                            ) : selectedMHR ? (
                              <p className="text-xs text-warning">
                                {selectedMHR.machineName} has no labour rate in HR Rates —
                                labour is not costed for this line. Set it against the
                                machine in memory/ and re-seed.
                              </p>
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                The labour rate is the selected machine&apos;s own —
                                select a machine above.
                              </p>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    </>
                  )}

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Operators Required</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={setupManning}
                      onChange={(e) => {
                        setSetupManning(e.target.value);
                      }}
                      placeholder="Enter operators required"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Setup Time (mins)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={setupTime}
                      onChange={(e) => {
                        setSetupTime(e.target.value);
                      }}
                      placeholder="Enter setup time"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Batch Size</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={batchSize}
                      onChange={(e) => {
                        setBatchSize(e.target.value);
                      }}
                      placeholder="Enter batch size"
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Number of Heads</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={heads}
                      onChange={(e) => {
                        setHeads(e.target.value);
                      }}
                      placeholder="Enter number of heads"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Cycle Time</Label>
                    <div className="flex gap-2">
                      <CycleTimeInput
                        value={cycleTime}
                        onChange={(seconds) => {
                          setCycleTime(seconds);
                          setCycleCalculation(null);
                        }}
                        placeholder="Enter cycle time"
                        required
                        className="flex-1"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() => {
                          setCalculatorTarget('cycleTime');
                          setCalculatorOpen(true);
                        }}
                        title="Use Calculator"
                      >
                        <CalculatorIcon className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Parts/Cycle</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="1"
                      value={partsPerCycle}
                      onChange={(e) => {
                        setPartsPerCycle(e.target.value);
                      }}
                      placeholder="Enter parts per cycle"
                      required
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Scrap %</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={scrap}
                    onChange={(e) => {
                      setScrap(e.target.value);
                    }}
                    placeholder="Enter scrap percentage"
                  />
                </div>

                <Card className="bg-primary/10 border border-primary/20">
                  <CardContent className="pt-6">
                    <Label className="block mb-2">Total Cost</Label>
                    <div className="flex items-center gap-2">
                      <span className="text-2xl font-bold text-primary">
                        {currencySymbol}
                        {(() => {
                          const displayTotal =
                            (totalCost + lineOtherCostUsd) * conversionRate;
                          return displayTotal > 0 && displayTotal < 0.01
                            ? displayTotal.toFixed(4)
                            : displayTotal.toFixed(2);
                        })()}
                      </span>
                    </div>
                    {lineOtherCostUsd > 0 && (
                      <p className="text-xs text-muted-foreground mt-1">
                        Includes {currencySymbol}
                        {(lineOtherCostUsd * conversionRate).toFixed(4)} per part this
                        line charges beyond machine and crew time (energy, consumables);
                        it is kept when you save.
                      </p>
                    )}
                    {costPreviewError ? (
                      <p className="text-xs text-destructive mt-1">
                        <Mark kind="warn" /> Not calculated — {costPreviewError}
                      </p>
                    ) : !costPreviewInput ? (
                      <p className="text-xs text-warning mt-1">
                        Enter Cycle Time, Batch Size and Parts/Cycle (all greater than
                        zero) to calculate.
                      </p>
                    ) : effectiveMachineRate <= 0 && effectiveLaborRate <= 0 ? (
                      <p className="text-xs text-warning mt-1">
                        No machine or labour rate resolved — select a Machine and Labour
                        Type above, or enter rates manually.
                      </p>
                    ) : null}
                  </CardContent>
                </Card>
              </div>

              {submitError && (
                <p className="text-xs text-destructive mt-2">
                  <Mark kind="warn" /> {submitError}
                </p>
              )}
              <DialogFooter className="mt-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    Number(cycleTime) <= 0 ||
                    Number(batchSize) <= 0 ||
                    Number(partsPerCycle) <= 0
                  }
                >
                  {editData ? 'Update Process' : 'Add Process'}
                </Button>
              </DialogFooter>
            </form>
          </div>
        </DialogContent>
      </Dialog>

      <Sheet
        open={calculatorOpen}
        onOpenChange={(open) => {
          if (!open) {
            setShowLookupTable(false);
            setSelectedLookupField(null);
            setLookupTableData(null);
          }

          setCalculatorOpen(open);
        }}
        modal={false}
      >
        <SheetContent
          side="right"
          className="w-[600px] sm:w-[700px]"
          style={{ overflowY: 'auto' }}
          onInteractOutside={(e) => {
            e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
          }}
        >
          <SheetHeader>
            <SheetTitle>Calculator - {calculatorTarget}</SheetTitle>
            <SheetDescription>
              Use calculator to compute values for {calculatorTarget}
            </SheetDescription>
          </SheetHeader>

          <div className="mt-6 space-y-6">
            <div className="space-y-2">
              <Label>Select Calculator</Label>
              <Select
                value={selectedCalculatorId}
                onValueChange={(v) => {
                  setSelectedCalculatorId(v);
                  setUserOverrodeCalculator(true);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a calculator" />
                </SelectTrigger>
                <SelectContent>
                  {isLoadingCalculators ? (
                    <SelectItem key="loading" value="__loading__" disabled>
                      Loading calculators...
                    </SelectItem>
                  ) : calculatorsError ? (
                    <SelectItem key="error" value="__error__" disabled>
                      Error loading calculators
                    </SelectItem>
                  ) : calculatorsForDropdown.length > 0 ? (
                    calculatorsForDropdown.map((calc: any) => (
                      <SelectItem key={calc.id} value={calc.id}>
                        {calc.name}
                      </SelectItem>
                    ))
                  ) : (
                    <SelectItem key="no-calc" value="__none__" disabled>
                      No calculators available
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
              {ambiguousCalculatorChoices.length > 0 && (
                <div className="rounded-md border border-warning/40 bg-warning/5 p-2 space-y-1">
                  <p className="text-xs text-warning">
                    Machine class{' '}
                    <span className="font-medium">{selectedMachineClass}</span> is used by{' '}
                    {ambiguousCalculatorChoices.length} different operations, which are
                    priced by different formulas — pick the one this line represents
                    rather than letting the first be assumed:
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {ambiguousCalculatorChoices.map((choice) => (
                      <Button
                        key={`${choice.operation}-${choice.calculatorId ?? 'none'}`}
                        type="button"
                        size="sm"
                        variant={
                          choice.calculatorId &&
                          choice.calculatorId === selectedCalculatorId
                            ? 'default'
                            : 'outline'
                        }
                        disabled={!choice.calculatorId}
                        onClick={() => {
                          if (!choice.calculatorId) return;
                          setSelectedCalculatorId(choice.calculatorId);
                          setUserOverrodeCalculator(true);
                        }}
                        title={
                          choice.calculatorId
                            ? choice.calculatorName || undefined
                            : 'No calculator mapped to this operation'
                        }
                      >
                        {choice.operation}
                        {!choice.calculatorId ? ' (no calculator)' : ''}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {calculatorTarget === 'processCalculator' &&
                availableCalculators &&
                availableCalculators.length === 0 && (
                  <p className="text-xs text-warning">
                    No calculator is mapped to machine class{' '}
                    <span className="font-medium">
                      {selectedMachineClass || '(not resolved yet)'}
                    </span>
                    . You can still use general calculators.
                  </p>
                )}
              {calculatorTarget === 'processCalculator' && selectedCalculatorId && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSelectedProcessCalculatorId(selectedCalculatorId);
                    setCalculatorOpen(false);
                    setCalculatorResults(null);
                    setCalculatorError(null);
                    setCalculatorInputs({});
                    setCalculatorInputProvenance({});
                    setCalculatorTarget(null);
                  }}
                  className="w-full"
                >
                  Use This Calculator
                </Button>
              )}
            </div>

            {selectedCalculator && (
              <>
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Input Values</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {selectedCalculator.fields
                      ?.filter(
                        (field: CalculatorField) => field.fieldType !== 'calculated',
                      )
                      .filter(
                        (field: CalculatorField) =>
                          field.fieldName !== 'MHR per Hour' &&
                          field.fieldName !== 'LHR per Hour',
                      )
                      .filter(
                        (field: CalculatorField) =>
                          !relevantFieldNames || relevantFieldNames.has(field.fieldName),
                      )
                      .map((field: CalculatorField) => {
                        const hasLookupEye =
                          opensTable(sourceRefFor(field.fieldName)) ||
                          !!machinePickRef(field.fieldName) ||
                          (field.fieldType === 'database_lookup' &&
                            field.dataSource === 'processes') ||
                          !!field.sourceField?.startsWith('from_') ||
                          (field.dataSource === SM_LOOKUP_DATA_SOURCE &&
                            !!field.sourceField) ||
                          (field.dataSource === MACHINING_LOOKUP_DATA_SOURCE &&
                            !!field.sourceTable) ||
                          (field.fieldName === DESLAG_ALLOWANCE_FIELD &&
                            selectedMachineClass === 'deburring') ||
                          isTurretReferenceField(field.fieldName, selectedMachineClass) ||
                          isWaterjetReferenceField(
                            field.fieldName,
                            selectedMachineClass,
                          ) ||
                          !!resolveAdHocLookupTableKey(
                            field.fieldName,
                            selectedMachineClass,
                          );

                        return (
                          <CalculatorInputField
                            key={field.id}
                            field={field}
                            value={calculatorInputs[field.fieldName]}
                            provenance={calculatorInputProvenance[field.fieldName]}
                            gap={calculatorInputGaps[field.fieldName]}
                            selectOptions={SELECT_FIELD_OPTIONS[field.fieldName]}
                            hasLookupEye={hasLookupEye}
                            tonnageCheck={
                              field.fieldName === 'Selected Tonnage'
                                ? tonnageCheckOf(calculatorResults, calculatorInputs)
                                : null
                            }
                            onChange={handleFieldChange}
                            onBlur={handleFieldBlur}
                            onViewLookup={handleViewLookup}
                          />
                        );
                      })}

                    {selectedCalculator.fields?.some(
                      (f: CalculatorField) => f.fieldName === 'Laser Machine Power',
                    ) &&
                      (() => {
                        const capabilityPowerKw = selectedMHR?.powerKw;
                        const hasPower =
                          typeof capabilityPowerKw === 'number' && capabilityPowerKw > 0;
                        const isEstimated = selectedMHR?.capabilitySource === 'seed';
                        return (
                          <div className="rounded-md border border-border p-3 space-y-1 text-xs">
                            <div className="font-semibold text-sm mb-1">
                              Machine Capability
                            </div>
                            {hasPower ? (
                              <>
                                <div>
                                  Machine: {selectedMHR?.machineName ?? 'Unknown'}
                                </div>
                                <div>
                                  Laser Power:{' '}
                                  {(capabilityPowerKw * 1000).toLocaleString()} W
                                </div>
                                <div>
                                  Source:{' '}
                                  {isEstimated
                                    ? 'disclosed estimate from documented model specs'
                                    : 'machine capability record'}
                                </div>
                                {isEstimated ? (
                                  <>
                                    <div className="text-warning font-medium">
                                      Status: Estimated (not verified)
                                    </div>
                                    <div>
                                      Action: verify against this unit's nameplate/PO
                                      before finalizing
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-primary font-medium">
                                    Status: Verified
                                  </div>
                                )}
                              </>
                            ) : (
                              <>
                                <div className="text-destructive font-medium">
                                  Laser Power: Unavailable
                                </div>
                                <div>
                                  Reason:{' '}
                                  {selectedMHR
                                    ? `power_kw not defined for "${selectedMHR.machineName}"`
                                    : 'no machine selected'}
                                </div>
                                <div>Action: Add verified machine capability</div>
                              </>
                            )}
                          </div>
                        );
                      })()}

                    <Button
                      onClick={() => {
                        void handleExecuteCalculator();
                      }}
                      disabled={executeCalculator.isPending}
                      className="w-full"
                    >
                      <Play className="h-4 w-4 mr-2" />
                      {executeCalculator.isPending ? 'Calculating...' : 'Calculate'}
                    </Button>
                    {calculatorError && (
                      <p className="text-xs text-destructive mt-2">{calculatorError}</p>
                    )}
                  </CardContent>
                </Card>

                {calculatorResults && (
                  <Card className="border-primary">
                    <CardHeader>
                      <CardTitle className="text-lg">Results</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {calculatorTarget === 'cycleTime' && cycleWorking.length > 1 && (
                        <div className="space-y-2">
                          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            How it is calculated
                          </div>
                          <WorkingSteps steps={cycleWorking.slice(0, -1)} />
                        </div>
                      )}
                      {selectedCalculator.fields
                        ?.filter(
                          (field: CalculatorField) => field.fieldType === 'calculated',
                        )
                        .filter(
                          (field: CalculatorField) =>
                            calculatorTarget !== 'cycleTime' ||
                            isCycleTimeField(field.fieldName),
                        )
                        .map((field: CalculatorField) => {
                          const result = calculatorResults[field.fieldName];
                          const hasError =
                            result && typeof result === 'object' && 'error' in result;
                          const value = hasError
                            ? undefined
                            : result?.value !== undefined
                              ? result.value
                              : result;

                          return (
                            <div
                              key={field.id}
                              className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg"
                            >
                              <div>
                                <div className="font-medium">
                                  {field.displayLabel || field.fieldName}
                                </div>
                                {field.unit && !hasError && (
                                  <div className="text-xs text-muted-foreground">
                                    {field.unit}
                                  </div>
                                )}
                                {field.defaultValue && (
                                  <div className="text-xs text-muted-foreground font-mono">
                                    Why: {field.displayLabel || field.fieldName} ={' '}
                                    {field.defaultValue}
                                  </div>
                                )}
                                {!hasError && resultNumbers[field.fieldName] && (
                                  <div className="text-xs text-foreground/80 font-mono">
                                    = {resultNumbers[field.fieldName]}
                                  </div>
                                )}
                                {hasError && (
                                  <div
                                    className="text-xs text-destructive"
                                    title={result.error}
                                  >
                                    {result.error}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                {!hasError && (
                                  <div className="text-lg font-bold text-primary">
                                    {typeof value === 'number'
                                      ? formatFieldValue(value)
                                      : value || 'N/A'}
                                  </div>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    handleCalculatorValue(value);
                                  }}
                                  disabled={
                                    typeof value !== 'number' && typeof value !== 'string'
                                  }
                                >
                                  Use
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                    </CardContent>
                  </Card>
                )}

                {calculatorTarget === 'cycleTime' && lineWorking && (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">
                        This line: {lineWorking.groups.length} groups
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        The line runs this calculator once per group and its Cycle Time
                        comes from all of them. The inputs above are the first
                        group&apos;s; open a group to see its steps.
                      </p>
                      <LineGroupsWorking line={lineWorking} />
                    </CardContent>
                  </Card>
                )}

                {computedCycleTime && (
                  <Card className="border-primary bg-primary/5">
                    <CardHeader>
                      <CardTitle className="text-lg">Computed Cycle Time</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-2xl font-bold text-primary">
                            {formatCycleMin(computedCycleTime.totalTimeMin)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {formatStoredCycleSec(computedCycleTime.totalTimeSec)} — from
                            this calculator's "Total Time" result
                          </div>
                        </div>
                        <Button
                          size="sm"
                          onClick={() => {
                            handleCalculatorValue(computedCycleTime.totalTimeSec);
                          }}
                        >
                          Use as Cycle Time
                        </Button>
                      </div>

                      {computedCycleTime.formula && (
                        <div className="text-xs text-muted-foreground bg-secondary/50 rounded p-2 font-mono">
                          Total Time (sec) = {computedCycleTime.formula}
                        </div>
                      )}

                      <div className="text-xs">
                        {computedCycleTime.matchesCurrent ? (
                          <span className="text-success font-medium">
                            <Mark kind="ok" /> Matches the Cycle Time currently set on
                            this process (
                            {formatStoredCycleSec(computedCycleTime.currentCycleTimeSec)})
                            — this is the value Direct Process Costs will use.
                          </span>
                        ) : lineWorking ? (
                          <span className="text-warning font-medium">
                            This result is one of the line&apos;s{' '}
                            {lineWorking.groups.length} groups. The Cycle Time set on this
                            process,{' '}
                            {formatStoredCycleSec(computedCycleTime.currentCycleTimeSec)},
                            comes from all {lineWorking.groups.length} (see &quot;This
                            line&quot; above); &quot;Use as Cycle Time&quot; replaces it
                            with this one result.
                          </span>
                        ) : (
                          <span className="text-warning font-medium">
                            This process's saved Cycle Time is currently{' '}
                            {formatStoredCycleSec(computedCycleTime.currentCycleTimeSec)}{' '}
                            — click "Use as Cycle Time" so Direct Process Costs matches
                            this calculator.
                          </span>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {showLookupTable &&
        lookupTableData &&
        (() => (
          <>
            <div
              className={`fixed top-0 left-0 h-screen max-w-[95vw] bg-background border-r border-border shadow-xl z-60 flex flex-col ${lookupTableData.column_definitions.length > 5 ? 'w-[820px]' : 'w-[560px]'}`}
              style={{ pointerEvents: 'auto' }}
              onClick={(e) => {
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
            >
              <div className="shrink-0 flex items-center justify-between p-3 border-b border-border bg-background">
                <div>
                  <h3 className="font-semibold text-sm">Reference Table</h3>
                  <p className="text-xs text-muted-foreground">
                    {lookupTableData.tableName}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    e.nativeEvent?.stopImmediatePropagation?.();
                    setShowLookupTable(false);
                    setSelectedLookupField(null);
                    setLookupTableData(null);
                  }}
                  className="h-8 w-8 p-0"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M18 6 6 18"></path>
                    <path d="m6 6 12 12"></path>
                  </svg>
                </Button>
              </div>

              <ReferenceTable
                columns={lookupTableData.column_definitions}
                rows={lookupTableData.rows}
                fieldLabel={lookupTableData.fieldLabel}
                note={
                  <>
                    {lookupTableData.note && (
                      <span className="text-foreground">{lookupTableData.note} </span>
                    )}
                    {lookupTableData.matchedRowKeys && (
                      <span className="font-medium text-primary">
                        {Array.isArray(lookupTableData.matchedRowKeys)
                          ? 'The value in use is interpolated between the two rows marked ★.'
                          : 'The row marked ★ is the one in use.'}
                      </span>
                    )}
                  </>
                }
                isCurrent={(row) =>
                  isMatchedLookupRow(row, lookupTableData.matchedRowKeys)
                }
                currentTitle={`Currently used for ${lookupTableData.fieldLabel}`}
                currentRowRef={matchedCurrentRowRef}
                {...(lookupPicksMachine
                  ? {
                      pickRow: true,
                      canPick: (row: Record<string, unknown>) =>
                        filteredMHR.some((m) => m.id === String(row.id)),
                      cannotPickTitle:
                        'Not offered for this line (its process or location)',
                      pickHint: (
                        <>
                          Click a machine to use it for this line: its rates and its top
                          speed for{' '}
                          <strong className="text-foreground">{lookupFieldLabel}</strong>{' '}
                          come with it.
                        </>
                      ),
                    }
                  : {})}
                onPick={(value, row) => {
                  if (lookupPicksMachine) {
                    if (String(row.id) !== selectedMHRId) {
                      setSelectedMHRId(String(row.id));
                      setUserOverrodeMHR(true);
                      setOwnMachineRate(null);
                      setOwnLabourRate(null);
                    }
                  } else if (selectedLookupField)
                    setCalculatorInputs((prev: Record<string, any>) => ({
                      ...prev,
                      [selectedLookupField.fieldName]: value,
                    }));
                  setTimeout(() => {
                    setShowLookupTable(false);
                    setSelectedLookupField(null);
                    setLookupTableData(null);
                  }, 0);
                }}
              />
            </div>
          </>
        ))()}
    </>
  );
}
