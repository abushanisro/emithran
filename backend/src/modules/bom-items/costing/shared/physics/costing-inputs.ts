import {
  resolveScenarioBatchSize,
  resolveScenarioLocation,
  resolveScenarioProductionLifeYears,
} from './scenario-overrides';

export const BATCHES_PER_YEAR = 4;

export const COSTING_INPUT_DEFAULTS = {
  batchSize: 1,
  productionLifeYears: 5,
} as const;

type CostingInputSource =
  'request' | 'scenario_override' | 'item_column' | 'derived' | 'default' | 'absent';

interface CostingInputProvenance {
  batchSize: CostingInputSource;
  location: CostingInputSource;
  annualVolume: CostingInputSource;
  productionLifeYears: CostingInputSource;
}

export interface CostingInputs {
  readonly batchSize: number;
  readonly location: string | null;
  readonly annualVolume: number | null;
  readonly productionLifeYears: number;
  readonly derivedBatchSize: number | null;
  readonly provenance: CostingInputProvenance;
}

interface ResolveCostingInputsArgs {
  requested?: {
    batchSize?: number | null;
    location?: string | null;
    productionLifeYears?: number | null;
  } | null;
  scenarioOverrides?: Record<string, unknown> | null;
  item?: { annualVolume?: number | null } | null;
}

function positiveInt(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : null;
}

function positiveNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function nonEmptyString(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function resolveCostingInputs(args: ResolveCostingInputsArgs): CostingInputs {
  const { requested, scenarioOverrides, item } = args;

  const columnAnnualVolume = positiveInt(item?.annualVolume);
  const annualVolume = columnAnnualVolume;
  const annualVolumeSource: CostingInputSource =
    columnAnnualVolume !== null ? 'item_column' : 'absent';

  const requestedBatch = positiveInt(requested?.batchSize);
  const overrideBatch = resolveScenarioBatchSize(scenarioOverrides);
  const derivedBatch =
    annualVolume !== null
      ? Math.max(1, Math.ceil(annualVolume / BATCHES_PER_YEAR))
      : null;
  const batchSize =
    requestedBatch ?? overrideBatch ?? derivedBatch ?? COSTING_INPUT_DEFAULTS.batchSize;
  const batchSource: CostingInputSource =
    requestedBatch !== null
      ? 'request'
      : overrideBatch !== null
        ? 'scenario_override'
        : derivedBatch !== null
          ? 'derived'
          : 'default';

  const requestedLocation = nonEmptyString(requested?.location);
  const overrideLocation = resolveScenarioLocation(scenarioOverrides);
  const location = requestedLocation ?? overrideLocation;
  const locationSource: CostingInputSource =
    requestedLocation !== null
      ? 'request'
      : overrideLocation !== null
        ? 'scenario_override'
        : 'absent';

  const requestedLife = positiveNumber(requested?.productionLifeYears);
  const overrideLife = resolveScenarioProductionLifeYears(scenarioOverrides);
  const productionLifeYears =
    requestedLife ?? overrideLife ?? COSTING_INPUT_DEFAULTS.productionLifeYears;
  const lifeSource: CostingInputSource =
    requestedLife !== null
      ? 'request'
      : overrideLife !== null
        ? 'scenario_override'
        : 'default';

  return {
    batchSize,
    location,
    annualVolume,
    productionLifeYears,
    derivedBatchSize: derivedBatch,
    provenance: {
      batchSize: batchSource,
      location: locationSource,
      annualVolume: annualVolumeSource,
      productionLifeYears: lifeSource,
    },
  };
}

type StaleInputKey = 'batchSize' | 'location';

interface PersistedCostingInputs {
  batchSize?: number | null;
  location?: string | null;
}

export function findStaleInputKeys(
  persisted: PersistedCostingInputs,
  effective: Pick<CostingInputs, 'batchSize' | 'location'>,
): StaleInputKey[] {
  const stale: StaleInputKey[] = [];

  const persistedBatch = positiveInt(persisted.batchSize);
  if (persistedBatch !== null && persistedBatch !== effective.batchSize)
    stale.push('batchSize');

  const persistedLocation = nonEmptyString(persisted.location);
  if (
    persistedLocation !== null &&
    effective.location !== null &&
    persistedLocation !== effective.location
  ) {
    stale.push('location');
  }

  return stale;
}
