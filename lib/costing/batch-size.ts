export const BATCHES_PER_YEAR = 4;

export function batchSizeFor(annualVolume: number | null | undefined): number {
  return annualVolume != null && Number.isFinite(annualVolume) && annualVolume > 0
    ? Math.max(1, Math.ceil(annualVolume / BATCHES_PER_YEAR))
    : 1;
}
