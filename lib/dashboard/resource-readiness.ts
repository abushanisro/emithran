import {
  OPTIONAL_MODULES,
  isModuleEnabled,
  type OptionalModule,
} from '@/lib/features/modules';

export interface ResourceCounts {
  vendors: number;
  rawMaterials: number;
  machines: number;
  labourRates: number;
}

export function resourceReadiness(
  counts: ResourceCounts,
  off?: ReadonlySet<OptionalModule>,
): number {
  const has = (n: number, points: number) => (n > 0 ? points : 0);
  if (isModuleEnabled('vendors', off)) {
    return Math.min(
      30,
      has(counts.vendors, 8) +
        has(counts.rawMaterials, 8) +
        has(counts.machines, 7) +
        has(counts.labourRates, 7),
    );
  }
  return (
    has(counts.rawMaterials, 10) + has(counts.machines, 10) + has(counts.labourRates, 10)
  );
}

export function offeredModules<T extends { id: string }>(
  modules: readonly T[],
  off?: ReadonlySet<OptionalModule>,
): T[] {
  const optional = OPTIONAL_MODULES as readonly string[];
  return modules.filter(
    (m) => !optional.includes(m.id) || isModuleEnabled(m.id as OptionalModule, off),
  );
}
