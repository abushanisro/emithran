export interface CatalogIdentity {
  processRoute: string;
  operation: string;
}

export type LineIdentity =
  | { ok: true; processRoute: string; operation: string; source: 'saved' | 'catalog' }
  | { ok: false; reason: string };

export function resolveLineIdentity(input: {
  savedMachineClass: string | null | undefined;
  savedProcessRoute: string;
  savedOperation: string;
  selectedMachineClass: string;
  selectedOperation: string;
  classCatalog: CatalogIdentity | null | undefined;
  sameMachine?: boolean;
}): LineIdentity {
  if (
    keepsSavedOperation(
      input.savedMachineClass,
      input.selectedMachineClass,
      input.sameMachine,
    ) &&
    input.savedProcessRoute
  ) {
    return {
      ok: true,
      processRoute: input.savedProcessRoute,
      operation: input.selectedOperation || input.savedOperation,
      source: 'saved',
    };
  }
  if (input.classCatalog) {
    return {
      ok: true,
      processRoute: input.classCatalog.processRoute,
      operation: input.selectedOperation || input.classCatalog.operation,
      source: 'catalog',
    };
  }
  return {
    ok: false,
    reason: input.selectedMachineClass
      ? `Machine class "${input.selectedMachineClass}" has no single process-catalog row, so this line's route and operation cannot be set — choose a machine whose class is in the process catalog.`
      : 'Choose a machine first — the line’s route and operation come from its machine class.',
  };
}

export function keepsSavedOperation(
  savedMachineClass: string | null | undefined,
  selectedMachineClass: string,
  sameMachine = false,
): boolean {
  return (
    (!!savedMachineClass && savedMachineClass === selectedMachineClass) || sameMachine
  );
}

export function findDuplicateOperation(
  existing: ReadonlyArray<{
    id?: string | null;
    opNbr?: number | null;
    machineClass?: string | null;
    operation?: string | null;
  }>,
  candidate: { id?: string | null; machineClass: string; operation: string },
): { opNbr: number | null } | null {
  const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
  if (!norm(candidate.machineClass) || !norm(candidate.operation)) return null;
  const hit = existing.find(
    (p) =>
      p.id !== candidate.id &&
      norm(p.machineClass) === norm(candidate.machineClass) &&
      norm(p.operation) === norm(candidate.operation),
  );
  return hit ? { opNbr: hit.opNbr ?? null } : null;
}
