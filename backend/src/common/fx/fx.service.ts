import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  ANCHOR_CURRENCY,
  ExchangeRateService,
} from '../exchange-rate/exchange-rate.service';
import {
  CURRENCY_SYMBOLS,
  LOCATION_INFO,
  listFactoryLocations,
} from '../../modules/bom-items/costing/shared/core/location-info';
import { FxRateCacheService } from './fx-rate-cache.service';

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

@Injectable()
export class FxService {
  constructor(
    private readonly fxRateCacheService: FxRateCacheService,
    private readonly exchangeRateService: ExchangeRateService,
  ) {}

  resolveFactoryCurrency(location: string): { code: string; symbol: string } {
    const info = LOCATION_INFO[location] ?? LOCATION_INFO['Other'];
    return { code: info.code, symbol: info.symbol };
  }

  listFactories(): Array<{ location: string; code: string; symbol: string }> {
    return listFactoryLocations();
  }

  async listCurrencies(
    accessToken: string | null,
  ): Promise<Array<{ code: string; symbol: string; name: string }>> {
    const currencies = await this.exchangeRateService.listCurrencies(accessToken);
    return currencies.map(({ code, name }) => ({
      code,
      name,
      symbol: CURRENCY_SYMBOLS[code] ?? isoSymbol(code),
    }));
  }

  async getRate(params: {
    base: string;
    quote: string;
    rateType: FxRateType;
    accessToken: string | null;
    organizationId: string;
    customRate?: number;
    customReason?: string;
  }): Promise<FxRateResult> {
    const base = params.base.toUpperCase();
    const quote = params.quote.toUpperCase();
    const retrievedAt = new Date().toISOString();

    if (base === quote) {
      return {
        rate: 1,
        base,
        quote,
        rateType: params.rateType,
        provider: null,
        source: 'identity',
        rateDate: todayIso(),
        retrievedAt,
        stale: false,
      };
    }

    if (params.rateType === 'custom') {
      if (params.customRate == null || !(params.customRate > 0)) {
        throw new UnprocessableEntityException(
          'A custom FX rate requires a positive rate value.',
        );
      }
      if (!params.customReason?.trim()) {
        throw new UnprocessableEntityException('A custom FX rate requires a reason.');
      }
      return {
        rate: params.customRate,
        base,
        quote,
        rateType: 'custom',
        provider: null,
        source: 'user-entered',
        rateDate: todayIso(),
        retrievedAt,
        stale: false,
        customReason: params.customReason.trim(),
      };
    }

    if (params.rateType === 'budget') {
      const rates = await this.exchangeRateService.getSnapshot(
        params.accessToken,
        params.organizationId,
      );
      const missing = [base, quote].filter((c) => c !== ANCHOR_CURRENCY && !rates.has(c));
      if (missing.length > 0) {
        throw new UnprocessableEntityException(
          `Budget FX rate unavailable: no exchange_rates row for ${ANCHOR_CURRENCY} → ${missing.join(' and ')}. ` +
            `Add one via the exchange_rates table/admin settings, or select Reference or Custom instead.`,
        );
      }
      const rate = rates.convertStrict(base, quote);
      const viaPivot = base !== ANCHOR_CURRENCY && quote !== ANCHOR_CURRENCY;
      return {
        rate,
        base,
        quote,
        rateType: 'budget',
        provider: null,
        source: viaPivot
          ? `exchange_rates (budget rate, ${ANCHOR_CURRENCY}→${base} and ${ANCHOR_CURRENCY}→${quote} cross-rate)`
          : 'exchange_rates (budget rate)',
        rateDate: null,
        retrievedAt,
        stale: false,
      };
    }

    const cached = await this.fxRateCacheService.getCachedOrFetch(base, quote);
    return {
      rate: cached.rate,
      base,
      quote,
      rateType: 'reference',
      provider: cached.provider,
      source: cached.providerSource,
      rateDate: cached.rateDate,
      retrievedAt: cached.retrievedAt,
      stale: cached.stale,
    };
  }

  async refresh(base: string, quote: string): Promise<FxRateResult> {
    const from = base.toUpperCase();
    const to = quote.toUpperCase();
    if (from === to) {
      return {
        rate: 1,
        base: from,
        quote: to,
        rateType: 'reference',
        provider: null,
        source: 'identity',
        rateDate: todayIso(),
        retrievedAt: new Date().toISOString(),
        stale: false,
      };
    }
    const cached = await this.fxRateCacheService.refresh(from, to);
    return {
      rate: cached.rate,
      base: from,
      quote: to,
      rateType: 'reference',
      provider: cached.provider,
      source: cached.providerSource,
      rateDate: cached.rateDate,
      retrievedAt: cached.retrievedAt,
      stale: cached.stale,
    };
  }
}

function isoSymbol(code: string): string {
  const part = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: code,
    currencyDisplay: 'narrowSymbol',
  })
    .formatToParts(0)
    .find((p) => p.type === 'currency');
  return part?.value ?? code;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
