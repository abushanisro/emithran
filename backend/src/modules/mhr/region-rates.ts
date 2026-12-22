import { CostRegionDto, MachineRegionRateDto } from './dto/region-rates.dto';

type Numeric = number | string | null;

export interface CostRegionRow {
  location: string;
  region: string;
  name: string;
  state: string;
  cluster: string;
  is_default: boolean;
}

export interface RegionCostInputRow {
  region: string;
  currency: string;
  electricity_per_kwh: Numeric;
  rent_per_m2_month: Numeric;
  as_of: string | null;
}

export interface MachineRegionRateRow {
  machine_id: string;
  region: string;
  currency: string;
  machine_price: Numeric;
  direct_rate: Numeric;
  indirect_rate: Numeric;
  machine_rate: Numeric;
  labour_rate: Numeric;
  components: Record<string, unknown> | null;
  machine:
    | { rate_fx: string | number | null }
    | Array<{ rate_fx: string | number | null }>
    | null;
}

export function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toCostRegions(
  regions: CostRegionRow[],
  inputs: RegionCostInputRow[],
): CostRegionDto[] {
  const inputOf = new Map(inputs.map((row) => [row.region, row]));
  return regions
    .map((row) => {
      const input = inputOf.get(row.region);
      return {
        location: row.location,
        region: row.region,
        name: row.name,
        state: row.state,
        cluster: row.cluster,
        isDefault: row.is_default === true,
        currency: input?.currency?.trim() || null,
        electricityPerKwh: numberOrNull(input?.electricity_per_kwh),
        rentPerM2Month: numberOrNull(input?.rent_per_m2_month),
        asOf: input?.as_of ?? null,
      };
    })
    .sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name),
    );
}

export function toMachineRegionRate(
  row: MachineRegionRateRow,
): MachineRegionRateDto | null {
  const machinePrice = numberOrNull(row.machine_price);
  const directRate = numberOrNull(row.direct_rate);
  const indirectRate = numberOrNull(row.indirect_rate);
  if (machinePrice === null || directRate === null || indirectRate === null) return null;
  const machine = Array.isArray(row.machine) ? row.machine[0] : row.machine;
  const localPerUsd = numberOrNull(machine?.rate_fx);
  const components: Record<string, number> = {};
  for (const [part, value] of Object.entries(row.components ?? {})) {
    const n = numberOrNull(value);
    if (n !== null) components[part] = n;
  }
  return {
    machineId: row.machine_id,
    region: row.region,
    currency: row.currency.trim(),
    machinePrice,
    directRate,
    indirectRate,
    machineRate:
      numberOrNull(row.machine_rate) ??
      Math.round((directRate + indirectRate) * 100) / 100,
    labourRate: numberOrNull(row.labour_rate),
    components,
    localPerUsd: localPerUsd !== null && localPerUsd > 0 ? localPerUsd : null,
  };
}
