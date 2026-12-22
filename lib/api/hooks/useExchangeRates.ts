import { useQuery } from '@tanstack/react-query';

import { apiClient } from '../client';

import type { ExchangeRateRow } from './useFx';

export type ExchangeRateMap = Record<string, number>;

export function inrRatesFromUsdTable(rows: readonly ExchangeRateRow[]): ExchangeRateMap {
  const inrPerUsd = rows.find((row) => row.currency.toUpperCase() === 'INR')?.rate;
  return inrPerUsd && inrPerUsd > 0 ? { INR: 1, USD: inrPerUsd } : { INR: 1 };
}

export function useExchangeRates() {
  return useQuery({
    queryKey: ['fx', 'exchange-rates'],
    queryFn: () => apiClient.get<ExchangeRateRow[]>('/exchange-rates'),
    select: inrRatesFromUsdTable,
    staleTime: 5 * 60 * 1000,
  });
}

export function convertToInr(
  amount: number,
  fromCurrency: string | null | undefined,
  rates: ExchangeRateMap,
): number {
  if (!fromCurrency || fromCurrency.toUpperCase() === 'INR') return amount;
  const rate = rates[fromCurrency.toUpperCase()];
  return rate ? amount * rate : amount;
}
