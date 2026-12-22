export interface FxProviderRate {
  rate: number;
  rateDate: string;
  providerTimestamp: string | null;
  sourceMetadata: Record<string, unknown>;
}

export interface FxRateProvider {
  readonly providerName: string;
  readonly providerSource: string;
  getRate(base: string, quote: string): Promise<FxProviderRate>;
}
