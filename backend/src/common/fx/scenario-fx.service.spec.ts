import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { ScenarioFxService } from './scenario-fx.service';

import type { FxRateType } from './fx.service';

const caller = { accessToken: 'token', organizationId: 'org-1' };

function make(
  rates: Partial<Record<FxRateType, number | Error>> = { reference: 89.92, budget: 83.5 },
) {
  const fx = {
    resolveFactoryCurrency: (location: string) => ({
      code: location === 'India' ? 'INR' : location === 'Germany' ? 'EUR' : 'USD',
      symbol: '',
    }),
    listCurrencies: jest.fn(() =>
      Promise.resolve([
        { code: 'INR', symbol: '₹', name: 'Indian Rupee' },
        { code: 'EUR', symbol: '€', name: 'Euro' },
      ]),
    ),
    getRate: jest.fn(
      ({
        base,
        quote,
        rateType,
      }: {
        base: string;
        quote: string;
        rateType: FxRateType;
      }) => {
        if (base === quote)
          return Promise.resolve({
            rate: 1,
            base,
            quote,
            rateType,
            provider: null,
            source: 'identity',
            rateDate: '2026-12-03',
            retrievedAt: 'now',
            stale: false,
          });
        const rate = rates[rateType];
        if (rate === undefined || rate instanceof Error)
          return Promise.reject(rate ?? new UnprocessableEntityException('no rate'));
        return Promise.resolve({
          rate,
          base,
          quote,
          rateType,
          provider: rateType === 'reference' ? 'frankfurter' : null,
          source: rateType === 'reference' ? 'ECB' : 'exchange_rates (budget rate)',
          rateDate: rateType === 'reference' ? '2026-12-02' : null,
          retrievedAt: 'now',
          stale: false,
        });
      },
    ),
  };
  return { service: new ScenarioFxService(fx as never), fx };
}

describe('ScenarioFxService', () => {
  it('knows a currency by its code, whatever its case: the dollar, and those of the exchange rate table', async () => {
    const { service, fx } = make();
    expect(await service.known(' inr ', 'token')).toBe('INR');
    expect(await service.known('usd', 'token')).toBe('USD');
    expect(await service.known('XXX', 'token')).toBeNull();
    for (const word of ['rupees', '₹', '', 'IN', 'INRS'])
      expect(await service.known(word, 'token')).toBeNull();
    expect(fx.listCurrencies).toHaveBeenCalledTimes(2);
  });

  it("takes the live reference rate from the factory's own currency, and keeps what it was and when", async () => {
    const { service, fx } = make();
    expect(await service.settingsFor('USA', 'INR', caller)).toEqual({
      scenarioCurrency: 'INR',
      fxSnapshot: {
        factoryCurrency: 'USD',
        scenarioCurrency: 'INR',
        provider: 'frankfurter',
        source: 'ECB',
        rate: 89.92,
        rateDate: '2026-12-02',
        rateType: 'reference',
        retrievedAt: 'now',
      },
    });
    expect(fx.getRate).toHaveBeenCalledTimes(1);
    expect(fx.getRate).toHaveBeenCalledWith({
      base: 'USD',
      quote: 'INR',
      rateType: 'reference',
      accessToken: 'token',
      organizationId: 'org-1',
    });
  });

  it("is one to one for a factory's own currency", async () => {
    const { service } = make();
    expect((await service.settingsFor('India', 'INR', caller)).fxSnapshot).toMatchObject({
      factoryCurrency: 'INR',
      scenarioCurrency: 'INR',
      rate: 1,
    });
  });

  it("takes the organization's budget rate where the reference source has none, and the reference rate where the budget asked first has none", async () => {
    const down = make({
      reference: new ServiceUnavailableException('the provider did not answer'),
      budget: 83.5,
    });
    expect(
      (await down.service.settingsFor('USA', 'INR', caller)).fxSnapshot,
    ).toMatchObject({ rate: 83.5, rateType: 'budget', rateDate: null });
    const noBudget = make({ reference: 89.92 });
    expect(
      (await noBudget.service.settingsFor('USA', 'INR', caller, 'budget')).fxSnapshot,
    ).toMatchObject({ rate: 89.92, rateType: 'reference' });
    expect(noBudget.fx.getRate.mock.calls.map(([asked]) => asked.rateType)).toEqual([
      'budget',
      'reference',
    ]);
  });

  it("asks for no budget rate without an organization: a budget rate is an organization's", async () => {
    const { service, fx } = make({ budget: 83.5 });
    await expect(
      service.settingsFor('USA', 'INR', { accessToken: 'token', organizationId: null }),
    ).rejects.toMatchObject({ response: { code: 'no_exchange_rate' } });
    expect(fx.getRate.mock.calls.map(([asked]) => asked.rateType)).toEqual(['reference']);
  });

  it('refuses, naming the pair, when neither kind has a rate, and never returns a rate that is not a positive number', async () => {
    await expect(
      make({}).service.settingsFor('Germany', 'INR', caller),
    ).rejects.toMatchObject({
      response: {
        code: 'no_exchange_rate',
        message: expect.stringContaining('from EUR to INR'),
      },
    });
    await expect(
      make({ reference: 0, budget: Number.NaN }).service.settingsFor(
        'USA',
        'INR',
        caller,
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});
