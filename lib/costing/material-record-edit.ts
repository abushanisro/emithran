export interface SavedMaterialRecord {
  scrap?: number | null;
  overhead?: number | null;
  unitCost?: number | null;
  reclaimRate?: number | null;
  quarter?: string | null;
  grossUsageIsOverridden?: boolean | null;
  grossUsageOverrideReason?: string | null;
}

export function fieldsOfRecord(record: SavedMaterialRecord): {
  scrap: number;
  overhead: number;
  unitCostUsd: number;
  reclaimRateUsd: number;
  quarter: string;
  priceIsTheRecords: boolean;
  grossIsTyped: boolean;
  grossTypedReason: string;
} {
  const unitCostUsd = Number(record.unitCost) || 0;
  const quarter = record.quarter ?? '';
  return {
    scrap: record.scrap ?? 0,
    overhead: record.overhead ?? 0,
    unitCostUsd,
    reclaimRateUsd: Number(record.reclaimRate) || 0,
    quarter: quarter.length > 0 ? quarter : 'q1',
    priceIsTheRecords: unitCostUsd > 0,
    grossIsTyped: record.grossUsageIsOverridden === true,
    grossTypedReason:
      record.grossUsageIsOverridden === true
        ? (record.grossUsageOverrideReason ?? '')
        : '',
  };
}

export function unitCostInUseUsd(prices: {
  recordUsd: number;
  databaseUsd: number;
  typedUsd: number;
}): number {
  return prices.recordUsd || prices.databaseUsd || prices.typedUsd || 0;
}

export function rateInDisplay(usd: number, usdToDisplayRate: number): number {
  return Number((usd * usdToDisplayRate).toFixed(4));
}

export function rateFromDisplay(shown: number, usdToDisplayRate: number): number {
  return usdToDisplayRate > 0 ? shown / usdToDisplayRate : shown;
}

export function pricesDiffer(a: number, b: number): boolean {
  return a > 0 && b > 0 && Math.abs(a - b) / a > 0.005;
}
