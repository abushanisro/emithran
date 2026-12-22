import type { RateSnapshot } from '../../../../../common/exchange-rate/exchange-rate.service';

export const RAW_MATERIAL_PRICE_CURRENCY = 'USD';

export function rawMaterialPricePerKg(
  usdPerKg: unknown,
  currencyCode: string,
  rates: Pick<RateSnapshot, 'convertStrict'>,
): number | null {
  const usd = Number(usdPerKg);
  return Number.isFinite(usd) && usd > 0
    ? usd * rates.convertStrict(RAW_MATERIAL_PRICE_CURRENCY, currencyCode)
    : null;
}
