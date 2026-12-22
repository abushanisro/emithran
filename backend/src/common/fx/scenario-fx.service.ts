import { Injectable, UnprocessableEntityException } from '@nestjs/common';

import { FxService } from './fx.service';

export interface ScenarioFxSettings {
  scenarioCurrency: string;
  fxSnapshot: {
    factoryCurrency: string;
    scenarioCurrency: string;
    provider: string | null;
    source: string | null;
    rate: number;
    rateDate: string | null;
    rateType: 'reference' | 'budget';
    retrievedAt: string;
  };
}

export interface FxCaller {
  accessToken: string;
  organizationId: string | null;
}

@Injectable()
export class ScenarioFxService {
  constructor(private readonly fx: FxService) {}

  async known(currency: string, accessToken: string): Promise<string | null> {
    const code = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) return null;
    if (code === 'USD') return code;
    return (await this.fx.listCurrencies(accessToken)).some((c) => c.code === code)
      ? code
      : null;
  }

  factoryCurrency(location: string): string {
    return this.fx.resolveFactoryCurrency(location).code;
  }

  async settingsFor(
    location: string,
    currency: string,
    caller: FxCaller,
    prefer: 'reference' | 'budget' = 'reference',
  ): Promise<ScenarioFxSettings> {
    const factoryCurrency = this.factoryCurrency(location);
    const kinds: ('reference' | 'budget')[] =
      prefer === 'budget' ? ['budget', 'reference'] : ['reference', 'budget'];
    for (const rateType of kinds) {
      if (rateType === 'budget' && !caller.organizationId) continue;
      try {
        const got = await this.fx.getRate({
          base: factoryCurrency,
          quote: currency,
          rateType,
          accessToken: caller.accessToken,
          organizationId: caller.organizationId ?? '',
        });
        if (Number.isFinite(got.rate) && got.rate > 0) {
          return {
            scenarioCurrency: currency,
            fxSnapshot: {
              factoryCurrency,
              scenarioCurrency: currency,
              provider: got.provider,
              source: got.source,
              rate: got.rate,
              rateDate: got.rateDate,
              rateType,
              retrievedAt: got.retrievedAt,
            },
          };
        }
      } catch {
        // This kind of rate has none for the pair (or its source did not answer): the other kind is asked.
      }
    }
    throw new UnprocessableEntityException({
      code: 'no_exchange_rate',
      message: `There is no exchange rate from ${factoryCurrency} to ${currency}: neither the reference rates nor the organization's budget rates have one.`,
    });
  }
}
