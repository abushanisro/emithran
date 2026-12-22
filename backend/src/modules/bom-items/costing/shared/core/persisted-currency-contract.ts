export const ROLLUP_REPORTING_CURRENCY = 'USD';

export interface PersistedLineCurrency {
  lineCurrency: string;
  localCurrency: string | null;
  rateFromLocal: number | null;
}

export type PersistedCostCurrencyBasis = 'legacy_unverified' | 'converted' | 'local';

export function rollupRejectionReason(lineCurrency: string): string | null {
  if (lineCurrency === ROLLUP_REPORTING_CURRENCY) return null;
  return (
    `process cost records feed the BOM cost rollup, which is denominated in ` +
    `${ROLLUP_REPORTING_CURRENCY} and cannot yet accept ${lineCurrency}`
  );
}

export function resolvePersistedCostCurrencyBasis(
  ctx: PersistedLineCurrency,
): PersistedCostCurrencyBasis {
  if (
    isIsoCode(ctx.lineCurrency) &&
    isIsoCode(ctx.localCurrency) &&
    ctx.lineCurrency === ctx.localCurrency
  ) {
    return 'local';
  }

  const traceable =
    !!ctx.localCurrency &&
    ctx.rateFromLocal != null &&
    Number.isFinite(ctx.rateFromLocal) &&
    ctx.rateFromLocal > 0;
  return traceable ? 'converted' : 'legacy_unverified';
}

interface PersistedMoneyRow {
  currency: string | null;
  cost_currency_basis: PersistedCostCurrencyBasis | null;
}

export function overlayRejectionReason(
  row: PersistedMoneyRow,
  summaryCurrency: string,
): string | null {
  if (!isTrustedPersistedBasis(row.cost_currency_basis)) {
    return `denomination unverified (basis ${row.cost_currency_basis ?? 'null'})`;
  }
  if (!isIsoCode(row.currency)) {
    return 'no declared currency';
  }
  if (row.currency !== summaryCurrency) {
    return `persisted in ${row.currency}, summary computed in ${summaryCurrency}`;
  }
  return null;
}

function isTrustedPersistedBasis(
  basis: PersistedCostCurrencyBasis | null | undefined,
): boolean {
  return basis === 'local' || basis === 'converted';
}

interface CostRecordCurrencyColumns {
  currency: string | null;
  cost_currency_basis: PersistedCostCurrencyBasis;
  cost_currency_local: string | null;
  cost_fx_rate_from_local: number | null;
}

const isIsoCode = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Z]{3}$/.test(v);

export function declareCostRecordCurrency(input: {
  declaredCurrency?: string | null;
  convertedFrom?: { fromCurrency: string; rateToStored: number } | null;
  storedCurrencyFallback?: string | null;
}): CostRecordCurrencyColumns {
  const { declaredCurrency, convertedFrom, storedCurrencyFallback } = input;

  const rate = convertedFrom?.rateToStored;
  const conversionIsTraceable =
    !!convertedFrom &&
    isIsoCode(convertedFrom.fromCurrency) &&
    rate != null &&
    Number.isFinite(rate) &&
    rate > 0;

  if (conversionIsTraceable && isIsoCode(declaredCurrency)) {
    return {
      currency: declaredCurrency,
      cost_currency_basis: 'converted',
      cost_currency_local: convertedFrom!.fromCurrency,
      cost_fx_rate_from_local: convertedFrom!.rateToStored,
    };
  }

  if (isIsoCode(declaredCurrency)) {
    return {
      currency: declaredCurrency,
      cost_currency_basis: 'local',
      cost_currency_local: declaredCurrency,
      cost_fx_rate_from_local: null,
    };
  }

  return {
    currency: isIsoCode(storedCurrencyFallback) ? storedCurrencyFallback : null,
    cost_currency_basis: 'legacy_unverified',
    cost_currency_local: null,
    cost_fx_rate_from_local: null,
  };
}
