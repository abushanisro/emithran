export function resolveEffective<T>(
  overrideValue: T | null | undefined,
  detectedValue: T | null | undefined,
  fallbackValue: T,
): T {
  if (overrideValue != null) return overrideValue;
  if (detectedValue != null) return detectedValue;
  return fallbackValue;
}

export function resolveEffectiveSheetThicknessMm(
  scenarioOverrides: Record<string, unknown> | null | undefined,
  detectedSheetThicknessMm: number | null | undefined,
  fallbackSheetThicknessMm: number,
): number {
  const raw = scenarioOverrides?.['sheetThicknessMm'];
  const overrideValue =
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
  return resolveEffective(
    overrideValue,
    detectedSheetThicknessMm,
    fallbackSheetThicknessMm,
  );
}

type ScenarioFxRateType = 'reference' | 'budget' | 'custom';

interface ScenarioFxSnapshot {
  factoryCurrency: string;
  scenarioCurrency: string;
  provider: string | null;
  source: string | null;
  rate: number;
  rateDate: string | null;
  rateType: ScenarioFxRateType;
  retrievedAt: string;
  customReason?: string;
}

interface ScenarioAskPrice {
  amount: number;
  currency: string;
}

export function resolveScenarioCurrency(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): string | null {
  const raw = scenarioOverrides?.['scenarioCurrency'];
  return typeof raw === 'string' && /^[A-Z]{3}$/.test(raw) ? raw : null;
}

export function resolveScenarioFxSnapshot(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): ScenarioFxSnapshot | null {
  const raw = scenarioOverrides?.['fxSnapshot'];
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (
    typeof s.factoryCurrency !== 'string' ||
    typeof s.scenarioCurrency !== 'string' ||
    typeof s.rate !== 'number' ||
    !(s.rate > 0)
  ) {
    return null;
  }
  const rateType: ScenarioFxRateType =
    s.rateType === 'reference' || s.rateType === 'budget' || s.rateType === 'custom'
      ? s.rateType
      : 'reference';
  return {
    factoryCurrency: s.factoryCurrency,
    scenarioCurrency: s.scenarioCurrency,
    provider: typeof s.provider === 'string' ? s.provider : null,
    source: typeof s.source === 'string' ? s.source : null,
    rate: s.rate,
    rateDate: typeof s.rateDate === 'string' ? s.rateDate : null,
    rateType,
    retrievedAt:
      typeof s.retrievedAt === 'string' ? s.retrievedAt : new Date(0).toISOString(),
    customReason: typeof s.customReason === 'string' ? s.customReason : undefined,
  };
}

export function resolveScenarioAskPrice(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): ScenarioAskPrice | null {
  const raw = scenarioOverrides?.['askPrice'];
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.amount !== 'number' || !(s.amount >= 0) || typeof s.currency !== 'string')
    return null;
  return { amount: s.amount, currency: s.currency };
}

export function resolveScenarioBatchSize(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): number | null {
  const raw = scenarioOverrides?.['batchSize'];
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1
    ? Math.floor(raw)
    : null;
}

export function resolveScenarioLocation(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): string | null {
  const raw = scenarioOverrides?.['location'];
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
}

export function resolveScenarioProductionLifeYears(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): number | null {
  const raw = scenarioOverrides?.['productionLifeYears'];
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function resolveScenarioCavityCount(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): number | null {
  const raw = scenarioOverrides?.['cavityCount'];
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null;
}

export const MOLDING_ROUTE_KEY = 'moldingRoute';
export function resolveScenarioMoldingRoute(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): string | null {
  const raw = scenarioOverrides?.[MOLDING_ROUTE_KEY];
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
}

export function resolveMoldingSecondaryChecks(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): { insertPullTest: boolean; weightCheck: boolean } {
  return {
    insertPullTest: scenarioOverrides?.['moldingInsertPullTest'] === true,
    weightCheck: scenarioOverrides?.['moldingWeightCheck'] === true,
  };
}

type ScenarioStockForm =
  | 'round_bar'
  | 'hex_bar'
  | 'rectangular_bar'
  | 'square_bar'
  | 'plate'
  | 'round_tube'
  | 'billet';
const VALID_SCENARIO_STOCK_FORMS: ReadonlySet<string> = new Set([
  'round_bar',
  'hex_bar',
  'rectangular_bar',
  'square_bar',
  'plate',
  'round_tube',
  'billet',
]);

export function resolveScenarioStockForm(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): ScenarioStockForm | null {
  const raw = scenarioOverrides?.['stockForm'];
  return typeof raw === 'string' && VALID_SCENARIO_STOCK_FORMS.has(raw)
    ? (raw as ScenarioStockForm)
    : null;
}

const nonNegative = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
const flag = (raw: unknown): boolean | null => (typeof raw === 'boolean' ? raw : null);

export function resolveScenarioStockAllowanceMm(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): number | null {
  return nonNegative(scenarioOverrides?.['stockAllowanceMm']);
}

export function resolveScenarioStockSnap(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): boolean | null {
  return flag(scenarioOverrides?.['stockSnap']);
}

export function resolveScenarioStockRemnantMm(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): number | null {
  return nonNegative(scenarioOverrides?.['stockRemnantMm']);
}

export function resolveScenarioStockScrapCredit(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): boolean | null {
  return flag(scenarioOverrides?.['stockScrapCredit']);
}

type ScenarioStockRoughingTechnique =
  'all_bulk_milling' | 'perimeter_milling_dropoff' | 'plate_cutting_dropoff';
const VALID_SCENARIO_ROUGHING_TECHNIQUES: ReadonlySet<string> = new Set([
  'all_bulk_milling',
  'perimeter_milling_dropoff',
  'plate_cutting_dropoff',
]);

export function resolveScenarioStockRoughingTechnique(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): ScenarioStockRoughingTechnique | null {
  const raw = scenarioOverrides?.['stockRoughingTechnique'];
  return typeof raw === 'string' && VALID_SCENARIO_ROUGHING_TECHNIQUES.has(raw)
    ? (raw as ScenarioStockRoughingTechnique)
    : null;
}
