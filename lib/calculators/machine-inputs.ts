import type { SourceRef } from './input-source';

const LIVE_TOOL_COLUMN = 'specs.live_tooling_speed_rpm';

export function runsOnLiveTool(
  refs: Readonly<Record<string, SourceRef>> | null | undefined,
): boolean {
  return Object.values(refs ?? {}).some(
    (r) => r.kind === 'machine' && r.column === LIVE_TOOL_COLUMN,
  );
}

export function machineFieldsOf(
  refs: Readonly<Record<string, SourceRef>> | null | undefined,
): Set<string> {
  return new Set(
    Object.entries(refs ?? {})
      .filter(([, r]) => r.kind === 'machine')
      .map(([f]) => f),
  );
}

export function readFromAnotherMachine(
  refs: Readonly<Record<string, SourceRef>> | null | undefined,
  machineId: string | null | undefined,
): boolean {
  return (
    !!machineId &&
    Object.values(refs ?? {}).some(
      (r) => r.kind === 'machine' && r.machineId !== machineId,
    )
  );
}

export function allReadFrom(
  shown: readonly (SourceRef | undefined)[],
  machineId: string,
): boolean {
  return (
    shown.length > 0 &&
    shown.every((r) => r?.kind === 'machine' && r.machineId === machineId)
  );
}

export function isCleared(value: unknown): boolean {
  return (
    value === '' || value == null || (typeof value === 'string' && value.trim() === '')
  );
}

export const CLEARED_PROVENANCE =
  'No value: enter one (Calculate names what it is missing)';

export function isEntry(alreadyEntered: boolean, filled: unknown, now: unknown): boolean {
  return alreadyEntered || filled === undefined || Number(now) !== Number(filled);
}
