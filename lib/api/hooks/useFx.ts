import { useQuery, useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../client';
import { useAuthEnabledWith } from './useAuthEnabled';

export interface FactoryCurrencyInfo {
  code: string;
  symbol: string;
}

export interface FactoryLocationInfo {
  location: string;
  code: string;
  symbol: string;
}

export interface CurrencyInfo {
  code: string;
  symbol: string;
  name: string;
}

export type FxRateType = 'reference' | 'budget' | 'custom';

export interface FxRateResult {
  rate: number;
  base: string;
  quote: string;
  rateType: FxRateType;
  provider: string | null;
  source: string | null;
  rateDate: string | null;
  retrievedAt: string;
  stale: boolean;
  customReason?: string;
}

export function useFactoryCurrency(location: string | undefined) {
  return useQuery({
    queryKey: ['fx', 'factory-currency', location],
    queryFn: () =>
      apiClient.get<FactoryCurrencyInfo>(
        `/factory-currencies?location=${encodeURIComponent(location!)}`,
      ),
    enabled: useAuthEnabledWith(!!location),
    staleTime: Infinity,
  });
}

export function useFactories() {
  return useQuery({
    queryKey: ['fx', 'factories'],
    queryFn: () => apiClient.get<FactoryLocationInfo[]>('/factories'),
    enabled: useAuthEnabledWith(true),
    staleTime: Infinity,
  });
}

export function useCurrencies() {
  return useQuery({
    queryKey: ['fx', 'currencies'],
    queryFn: () => apiClient.get<CurrencyInfo[]>('/currencies'),
    enabled: useAuthEnabledWith(true),
    staleTime: 5 * 60 * 1000,
  });
}

export interface ExchangeRateRow {
  currency: string;
  name: string | null;
  rate: number;
  source: 'organization' | 'default';
  defaultRate: number;
  effectiveDate: string;
  editedBy: string | null;
  editReason: string | null;
  sourceActive: boolean | null;
  sourceModifiedBy: string | null;
  sourceModifiedAt: string | null;
  updatedAt: string;
}

export function useExchangeRates(enabled = true) {
  return useQuery({
    queryKey: ['fx', 'exchange-rates'],
    queryFn: () => apiClient.get<ExchangeRateRow[]>('/exchange-rates'),
    enabled: useAuthEnabledWith(enabled),
  });
}

export const FX_RATE_CHANGE_NEEDS_CONFIRMATION = 'FX_RATE_CHANGE_NEEDS_CONFIRMATION';

export function useSetExchangeRate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      currency,
      rate,
      reason,
      confirm,
    }: {
      currency: string;
      rate: number;
      reason: string;
      confirm?: boolean;
    }) =>
      apiClient.put<ExchangeRateRow[]>(
        `/exchange-rates/${encodeURIComponent(currency)}`,
        { rate, reason, ...(confirm ? { confirm: true } : {}) },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fx'] });
    },
  });
}

export function useFxRate(params: {
  base: string | undefined;
  quote: string | undefined;
  rateType: FxRateType;
  enabled?: boolean;
}) {
  const { base, quote, rateType, enabled = true } = params;
  return useQuery({
    queryKey: ['fx', 'rate', base, quote, rateType],
    queryFn: () =>
      apiClient.get<FxRateResult>(
        `/exchange-rates/effective?base=${encodeURIComponent(base!)}&quote=${encodeURIComponent(quote!)}&rateType=${rateType}`,
      ),
    enabled: useAuthEnabledWith(!!base && !!quote && enabled),
    staleTime: 60 * 1000,
  });
}

export function useFxRatesForCurrencies(
  codes: string[],
): Record<string, number | undefined> {
  const authEnabled = useAuthEnabledWith(true);
  const distinctCodes = Array.from(new Set(codes.filter((c) => c && c !== 'USD')));
  const results = useQueries({
    queries: distinctCodes.map((quote) => ({
      queryKey: ['fx', 'rate', 'USD', quote, 'reference'] as const,
      queryFn: () =>
        apiClient.get<FxRateResult>(
          `/exchange-rates/effective?base=USD&quote=${encodeURIComponent(quote)}&rateType=reference`,
          { silent: true },
        ),
      enabled: authEnabled,
      retry: false,
      throwOnError: false,
      staleTime: 60 * 1000,
    })),
  });
  const map: Record<string, number | undefined> = { USD: 1 };
  distinctCodes.forEach((code, i) => {
    map[code] = results[i]?.data?.rate;
  });
  return map;
}

export function useRefreshFxRate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ base, quote }: { base: string; quote: string }) =>
      apiClient.post<FxRateResult>('/exchange-rates/refresh', { base, quote }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ['fx', 'rate', variables.base, variables.quote],
      });
    },
  });
}

export function useFxRateOnDemand() {
  return useMutation({
    mutationFn: ({ base, quote }: { base: string; quote: string }) =>
      apiClient.get<FxRateResult>(
        `/exchange-rates/effective?base=${encodeURIComponent(base)}&quote=${encodeURIComponent(quote)}&rateType=reference`,
      ),
  });
}
