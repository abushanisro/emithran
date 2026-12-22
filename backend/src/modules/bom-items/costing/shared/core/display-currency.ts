import { resolveScenarioFxSnapshot } from '../physics/scenario-overrides';

import { CURRENCY_SYMBOLS, LOCATION_INFO } from './location-info';

export interface DisplayRates {
  convertStrict(fromCurrency: string, toCurrency: string): number;
}

export interface DisplayCurrency {
  currency: string;
  currencySymbol: string;
  rate: number;
  usdToDisplayRate: number;
}

export function factoryCurrencyOf(location: string): string {
  return (LOCATION_INFO[location] ?? LOCATION_INFO['Other']).code;
}

export function displayCurrencyOf(
  scenarioOverrides: Record<string, unknown> | null | undefined,
  localCurrencyCode: string,
  rates: DisplayRates,
): DisplayCurrency {
  const snapshot = resolveScenarioFxSnapshot(scenarioOverrides);
  if (snapshot && snapshot.factoryCurrency === localCurrencyCode) {
    const currency = snapshot.scenarioCurrency;
    return {
      currency,
      currencySymbol: CURRENCY_SYMBOLS[currency] ?? currency,
      rate: snapshot.rate,
      usdToDisplayRate:
        currency === 'USD'
          ? 1
          : rates.convertStrict('USD', localCurrencyCode) * snapshot.rate,
    };
  }
  if (localCurrencyCode === 'USD') {
    return { currency: 'USD', currencySymbol: '$', rate: 1, usdToDisplayRate: 1 };
  }
  return {
    currency: localCurrencyCode,
    currencySymbol: CURRENCY_SYMBOLS[localCurrencyCode] ?? localCurrencyCode,
    rate: 1,
    usdToDisplayRate: rates.convertStrict('USD', localCurrencyCode),
  };
}

export interface CostDisplay {
  currency: string;
  symbol: string;
  fromUsd: number;
  note: string | null;
}

export const USD_DISPLAY: CostDisplay = {
  currency: 'USD',
  symbol: '$',
  fromUsd: 1,
  note: null,
};

const placeOf = (
  scenarioOverrides: Record<string, unknown> | null | undefined,
): string => {
  const location = scenarioOverrides?.['location'];
  return typeof location === 'string' ? location.trim() : '';
};

const chosenCurrency = (
  scenarioOverrides: Record<string, unknown> | null | undefined,
  location: string,
): string | null => {
  const snapshot = resolveScenarioFxSnapshot(scenarioOverrides);
  return snapshot && snapshot.factoryCurrency === factoryCurrencyOf(location)
    ? snapshot.scenarioCurrency
    : null;
};

export function shownInAnotherCurrency(
  scenarioOverrides: Record<string, unknown> | null | undefined,
): boolean {
  const location = placeOf(scenarioOverrides);
  if (location === '') return false;
  return (
    (chosenCurrency(scenarioOverrides, location) ?? factoryCurrencyOf(location)) !== 'USD'
  );
}

const rateText = (rate: number): string =>
  rate.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: rate >= 100 ? 2 : 4,
  });

export function costDisplayOf(
  scenarioOverrides: Record<string, unknown> | null | undefined,
  rates: DisplayRates,
): CostDisplay {
  if (!shownInAnotherCurrency(scenarioOverrides)) return USD_DISPLAY;
  const location = placeOf(scenarioOverrides);
  const local = factoryCurrencyOf(location);
  const shown = displayCurrencyOf(scenarioOverrides, local, rates);
  if (!(shown.usdToDisplayRate > 0) || !Number.isFinite(shown.usdToDisplayRate))
    return USD_DISPLAY;
  const snapshot =
    chosenCurrency(scenarioOverrides, location) !== null
      ? resolveScenarioFxSnapshot(scenarioOverrides)
      : null;
  if (!snapshot) {
    return {
      currency: shown.currency,
      symbol: shown.currencySymbol,
      fromUsd: shown.usdToDisplayRate,
      note: `1 USD = ${rateText(shown.usdToDisplayRate)} ${shown.currency}, the organization's budget rate`,
    };
  }
  const taken =
    snapshot.rateType === 'custom'
      ? 'a rate entered by hand'
      : snapshot.rateType === 'budget'
        ? "the organization's budget rate"
        : `the reference rate${snapshot.rateDate ? ` of ${snapshot.rateDate}` : ''}`;
  const rate = `1 USD = ${rateText(shown.usdToDisplayRate)} ${shown.currency}`;
  const note =
    local === 'USD'
      ? `${rate}, ${taken}`
      : local === shown.currency
        ? `${rate}, the organization's budget rate`
        : `${rate}: the organization's budget rate to ${local}, then ${taken} to ${shown.currency}`;
  return {
    currency: shown.currency,
    symbol: shown.currencySymbol,
    fromUsd: shown.usdToDisplayRate,
    note,
  };
}

export function moneyIn(display: CostDisplay): (usd: unknown) => string | null {
  return (usd) => {
    if (usd === null || usd === undefined || usd === '') return null;
    const n = Number(usd);
    if (!Number.isFinite(n)) return null;
    const shown = n * display.fromUsd;
    const digits = Math.abs(shown) >= 1 || shown === 0 ? 2 : 3;
    return `${display.symbol}${shown.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  };
}
