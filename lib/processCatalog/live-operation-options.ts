export interface LiveOperationLine {
  process: string;
  machineClass: string;
  cycleTimeMin: number;
  featureBreakdown?: ReadonlyArray<{ name: string }>;
  featureOperations?: ReadonlyArray<{
    operation: string | null;
    featureType: string;
    instances: ReadonlyArray<unknown>;
  }>;
  catalogOperations?: ReadonlyArray<{
    operations: readonly string[];
    featureType: string;
    count: number;
    status: string;
  }>;
}

export interface LiveOperationOption {
  value: string;
  label: string;
  detail: string | null;
  cycleTimeMin: number;
  lineProcess: string;
  notOnPart?: true;
}

export interface CatalogOperation {
  operationCategory: string | null;
  featureType: string | null;
}

export function liveOperationOptions(
  lines: readonly LiveOperationLine[],
  machineClasses: ReadonlySet<string>,
  featureTypeByOperation: ReadonlyMap<string, string>,
  catalogOperations: readonly CatalogOperation[] = [],
  savedLineProcess: string | null = null,
): LiveOperationOption[] {
  const byValue = new Map<string, LiveOperationOption>();
  for (const line of lines) {
    if (!machineClasses.has(line.machineClass) || byValue.has(line.process)) continue;
    const features = (line.featureBreakdown ?? []).map((f) => f.name);
    const detail = features.length > 0 ? features.join(', ') : null;
    const catalogOps = catalogOperationsOf(line);
    if (catalogOps.length > 0) {
      for (const c of catalogOps) {
        if (byValue.has(c.operation)) continue;
        byValue.set(c.operation, {
          value: c.operation,
          label: `${c.operation} [${c.count}]`,
          detail,
          cycleTimeMin: 0,
          lineProcess: line.process,
        });
      }
      continue;
    }
    const featureType = featureTypeByOperation.get(line.process);
    byValue.set(line.process, {
      value: line.process,
      label: featureType ? `${line.process} // ${featureType}` : line.process,
      detail,
      cycleTimeMin: line.cycleTimeMin,
      lineProcess: line.process,
    });
  }
  addCatalogOperations(
    byValue,
    lines,
    machineClasses,
    catalogOperations,
    savedLineProcess,
  );
  return [...byValue.values()].sort(
    (a, b) =>
      Number(!!a.notOnPart) - Number(!!b.notOnPart) || a.label.localeCompare(b.label),
  );
}

function addCatalogOperations(
  byValue: Map<string, LiveOperationOption>,
  lines: readonly LiveOperationLine[],
  machineClasses: ReadonlySet<string>,
  catalogOperations: readonly CatalogOperation[],
  savedLineProcess: string | null,
): void {
  const hostProcess =
    lines.find((l) => machineClasses.has(l.machineClass))?.process ?? savedLineProcess;
  if (!hostProcess) return;
  for (const c of catalogOperations) {
    if (!c.operationCategory || !c.featureType) continue;
    const value = `${c.operationCategory} // ${c.featureType}`;
    if (byValue.has(value)) continue;
    byValue.set(value, {
      value,
      label: value,
      detail: null,
      cycleTimeMin: 0,
      lineProcess: hostProcess,
      notOnPart: true,
    });
  }
}

export function resolveSavedOperation(
  lines: readonly LiveOperationLine[],
  savedOperation: string,
  savedMachineClass: string,
): string {
  if (!savedOperation) return savedOperation;
  if (
    lines.some((l) => catalogOperationsOf(l).some((c) => c.operation === savedOperation))
  )
    return savedOperation;
  if (lines.some((l) => l.process === savedOperation)) return savedOperation;
  const onClass = new Set(
    lines.filter((l) => l.machineClass === savedMachineClass).map((l) => l.process),
  );
  return onClass.size === 1 ? [...onClass][0]! : savedOperation;
}

function catalogOperationsOf(
  line: LiveOperationLine,
): Array<{ operation: string; count: number }> {
  const byOp = new Map<string, number>();
  for (const f of line.featureOperations ?? []) {
    const op = `${f.operation ?? 'Operation not determined'} // ${f.featureType}`;
    byOp.set(op, (byOp.get(op) ?? 0) + f.instances.length);
  }
  for (const c of line.catalogOperations ?? []) {
    if (c.status === 'infeasible' || c.operations.length === 0) continue;
    const op = `${c.operations.join(' or ')} // ${c.featureType}`;
    byOp.set(op, (byOp.get(op) ?? 0) + c.count);
  }
  return [...byOp].map(([operation, count]) => ({ operation, count }));
}

export function effectiveOperation(input: {
  choice: string | null;
  options: ReadonlyArray<{ value: string }>;
  savedOperation: string;
  savedApplies: boolean;
}): string {
  const offered = (value: string) => input.options.some((o) => o.value === value);
  if (input.choice !== null && offered(input.choice)) return input.choice;
  if (input.savedApplies && input.savedOperation && offered(input.savedOperation))
    return input.savedOperation;
  return '';
}

export function operationChoices(input: {
  lines: readonly LiveOperationLine[] | undefined;
  machineClasses: ReadonlySet<string>;
  featureTypeByOperation: ReadonlyMap<string, string>;
  catalogOperations: readonly CatalogOperation[];
  savedOperation: string;
  savedApplies: boolean;
  categoryOperation: string | null;
}): LiveOperationOption[] {
  const base = liveOperationOptions(
    input.lines ?? [],
    input.machineClasses,
    input.featureTypeByOperation,
    input.catalogOperations,
    input.savedOperation || input.categoryOperation,
  );
  const saved = input.savedOperation;
  if (!input.savedApplies || !saved || base.some((o) => o.value === saved)) return base;
  return [
    ...base,
    {
      value: saved,
      label: `${saved} (saved on this line)`,
      detail: null,
      cycleTimeMin: 0,
      lineProcess: saved,
    },
  ];
}
