import { mhrCategoryOf } from '@/lib/utils/mhrCategoryOf';

export interface MachineRowForSelection {
  machineClass?: string | undefined;
  benchmarkSourceKey?: string | undefined;
  processGroup?: string | null | undefined;
  commodityCode?: string | null | undefined;
}

export function effectiveProcessGroupOf(row: MachineRowForSelection): string {
  return row.processGroup || row.commodityCode || '-';
}

export function filterHrRatesRows<
  T extends MachineRowForSelection & {
    machineName: string;
    machineDescription?: string | undefined;
  },
>(rows: readonly T[], processGroup: string, search: string): T[] {
  const inGroup = processGroup
    ? rows.filter((r) => effectiveProcessGroupOf(r) === processGroup)
    : [...rows];
  const term = search.trim().toLowerCase();
  if (!term) return inGroup;
  return inGroup.filter(
    (r) =>
      r.machineName.toLowerCase().includes(term) ||
      (r.machineDescription ?? '').toLowerCase().includes(term),
  );
}

export function optionsKeepingSelection(
  options: readonly string[],
  selected: string,
): string[] {
  return selected && !options.includes(selected)
    ? [...options, selected].sort()
    : [...options];
}

export function categoryOptionsFrom(
  rows: readonly MachineRowForSelection[],
  processGroup: string,
): string[] {
  return [...buildHrRatesIndex(rows).categoriesOf(processGroup)];
}

export function matchesProcessAndCategory(
  row: MachineRowForSelection,
  processGroup: string,
  category: string,
): boolean {
  if (mhrCategoryOf(row) !== category) return false;
  return effectiveProcessGroupOf(row) === processGroup;
}

export function categoryMachineClassesOf(
  rows: readonly MachineRowForSelection[],
  processGroup: string,
  category: string,
): Set<string> {
  return new Set(buildHrRatesIndex(rows).machineClassesOf(processGroup, category));
}

export function selectionForMachineClass(
  rows: readonly MachineRowForSelection[],
  machineClass: string,
  processGroup: string,
): { processGroup?: string; category?: string } {
  return buildHrRatesIndex(rows).selectionForMachineClass(machineClass, processGroup);
}

export function calculatorMappingsForMachineClass<T extends { machineClass?: string }>(
  mappings: readonly T[],
  machineClass: string,
): T[] {
  if (!machineClass) return [];
  return mappings.filter((m) => m.machineClass === machineClass);
}

export function unambiguousMapping<
  T extends { operation?: string | null; processRoute?: string | null },
>(
  mappingsForClass: readonly T[],
  lineOperation?: string | null,
  isStationLine = false,
): T | undefined {
  if (mappingsForClass.length === 1) return mappingsForClass[0];
  const op = lineOperation?.trim().toLowerCase();
  const named = op
    ? mappingsForClass.filter((m) => m.operation?.trim().toLowerCase() === op)
    : [];
  if (named.length === 1) return named[0];
  const stations = isStationLine
    ? mappingsForClass.filter((m) => !!m.operation && m.operation === m.processRoute)
    : [];
  return stations.length === 1 ? stations[0] : undefined;
}

export function identityMappings<T extends { isActive?: boolean }>(
  mappingsForClass: readonly T[],
): T[] {
  const active = mappingsForClass.filter((m) => m.isActive);
  return active.length > 0 ? active : [...mappingsForClass];
}

export interface HrRatesIndex {
  readonly processGroups: readonly string[];
  categoriesOf(processGroup: string): readonly string[];
  machineClassesOf(processGroup: string, category: string): ReadonlySet<string>;
  selectionForMachineClass(
    machineClass: string,
    processGroup: string,
  ): { processGroup?: string; category?: string };
}

const NO_CLASSES: ReadonlySet<string> = new Set();

type Nested = Map<string, Map<string, Set<string>>>;

function addNested(map: Nested, a: string, b: string, c: string): void {
  let inner = map.get(a);
  if (!inner) map.set(a, (inner = new Map()));
  let leaf = inner.get(b);
  if (!leaf) inner.set(b, (leaf = new Set()));
  leaf.add(c);
}

function only<T>(values: Iterable<T>): T | undefined {
  let found: T | undefined;
  let count = 0;
  for (const v of values) {
    if (++count > 1) return undefined;
    found = v;
  }
  return found;
}

export function buildHrRatesIndex(rows: readonly MachineRowForSelection[]): HrRatesIndex {
  const byGroup: Nested = new Map();
  const byClass: Nested = new Map();

  for (const row of rows) {
    const group = effectiveProcessGroupOf(row);
    if (group === '-') continue;
    const category = mhrCategoryOf(row);
    if (!byGroup.has(group)) byGroup.set(group, new Map());
    if (category === '-') continue;
    if (!byGroup.get(group)!.has(category)) byGroup.get(group)!.set(category, new Set());
    if (row.machineClass) {
      addNested(byGroup, group, category, row.machineClass);
      addNested(byClass, row.machineClass, group, category);
    }
  }

  const processGroups = [...byGroup.keys()].sort();
  const sortedCategories = new Map<string, readonly string[]>();
  for (const [group, categories] of byGroup)
    sortedCategories.set(group, [...categories.keys()].sort());

  return {
    processGroups,
    categoriesOf: (processGroup) => sortedCategories.get(processGroup) ?? [],
    machineClassesOf: (processGroup, category) =>
      byGroup.get(processGroup)?.get(category) ?? NO_CLASSES,
    selectionForMachineClass(machineClass, processGroup) {
      const groups = machineClass ? byClass.get(machineClass) : undefined;
      if (!groups) return {};
      const group = processGroup || only(groups.keys());
      if (!group) return {};
      const category = only(groups.get(group) ?? []);
      return { processGroup: group, ...(category ? { category } : {}) };
    },
  };
}
