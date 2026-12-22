import {
  ROLLUP_REPORTING_CURRENCY,
  declareCostRecordCurrency,
  overlayRejectionReason,
  resolvePersistedCostCurrencyBasis,
  rollupRejectionReason,
} from '../../../../../../modules/bom-items/costing/shared/core/persisted-currency-contract';

describe('persisted currency contract (migration 707)', () => {
  describe('rollupRejectionReason', () => {
    it('accepts the currency the BOM rollup is actually denominated in', () => {
      expect(rollupRejectionReason('USD')).toBeNull();
      expect(ROLLUP_REPORTING_CURRENCY).toBe('USD');
    });

    it('refuses a factory-local currency, naming both currencies', () => {
      const reason = rollupRejectionReason('INR');
      expect(reason).not.toBeNull();
      expect(reason).toContain('INR');
      expect(reason).toContain('USD');
    });

    it('refuses every non-USD display currency a scenario override can select', () => {
      for (const code of ['INR', 'CNY', 'EUR', 'GBP', 'VND']) {
        expect(rollupRejectionReason(code)).not.toBeNull();
      }
    });
  });

  describe('resolvePersistedCostCurrencyBasis', () => {
    it('marks a same-currency row local, not converted', () => {
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: 'USD',
          rateFromLocal: 1,
        }),
      ).toBe('local');
    });

    it('marks a genuine local-to-USD conversion converted', () => {
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: 'INR',
          rateFromLocal: 1 / 83.5,
        }),
      ).toBe('converted');
    });

    it('will not claim converted without the local currency', () => {
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: null,
          rateFromLocal: 1 / 83.5,
        }),
      ).toBe('legacy_unverified');
    });

    it('will not claim converted without the rate', () => {
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: 'INR',
          rateFromLocal: null,
        }),
      ).toBe('legacy_unverified');
    });

    it('rejects a rate that cannot describe a real conversion', () => {
      for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(
          resolvePersistedCostCurrencyBasis({
            lineCurrency: 'USD',
            localCurrency: 'INR',
            rateFromLocal: rate,
          }),
        ).toBe('legacy_unverified');
      }
    });

    it('claims local when the money is already in the factory currency', () => {
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'INR',
          localCurrency: 'INR',
          rateFromLocal: null,
        }),
      ).toBe('local');
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: 'USD',
          rateFromLocal: null,
        }),
      ).toBe('local');
    });

    it('will not claim local when the two currencies differ', () => {
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: 'INR',
          rateFromLocal: 1 / 83.5,
        }),
      ).toBe('converted');
      expect(
        resolvePersistedCostCurrencyBasis({
          lineCurrency: 'USD',
          localCurrency: null,
          rateFromLocal: null,
        }),
      ).toBe('legacy_unverified');
    });

    it('will not claim local on a non-ISO code', () => {
      for (const bad of ['inr', '', 'RUPEE', null]) {
        expect(
          resolvePersistedCostCurrencyBasis({
            lineCurrency: bad as string,
            localCurrency: bad as string,
            rateFromLocal: null,
          }),
        ).not.toBe('local');
      }
    });
  });
});

describe('overlayRejectionReason (P1b-iv-a)', () => {
  it('refuses a USD row when the summary was computed in INR', () => {
    const reason = overlayRejectionReason(
      { currency: 'USD', cost_currency_basis: 'converted' },
      'INR',
    );
    expect(reason).toBe('persisted in USD, summary computed in INR');
  });

  it('allows a USD row when the summary was computed in USD', () => {
    expect(
      overlayRejectionReason(
        { currency: 'USD', cost_currency_basis: 'converted' },
        'USD',
      ),
    ).toBeNull();
  });

  it('allows a local-basis row matching the summary currency', () => {
    expect(
      overlayRejectionReason({ currency: 'INR', cost_currency_basis: 'local' }, 'INR'),
    ).toBeNull();
  });

  it('refuses a legacy_unverified row even when its label matches', () => {
    const reason = overlayRejectionReason(
      { currency: 'USD', cost_currency_basis: 'legacy_unverified' },
      'USD',
    );
    expect(reason).toMatch(/unverified/);
  });

  it('refuses a row with no declared currency', () => {
    expect(
      overlayRejectionReason({ currency: null, cost_currency_basis: 'local' }, 'USD'),
    ).toBe('no declared currency');
  });

  it('refuses a row whose basis is missing entirely', () => {
    expect(
      overlayRejectionReason({ currency: 'USD', cost_currency_basis: null }, 'USD'),
    ).toMatch(/unverified/);
  });

  it('refuses in both directions', () => {
    expect(
      overlayRejectionReason({ currency: 'INR', cost_currency_basis: 'local' }, 'USD'),
    ).not.toBeNull();
    expect(
      overlayRejectionReason({ currency: 'USD', cost_currency_basis: 'local' }, 'INR'),
    ).not.toBeNull();
  });

  it('never converts or repairs, only accepts or explains', () => {
    const r = overlayRejectionReason(
      { currency: 'CNY', cost_currency_basis: 'converted' },
      'INR',
    );
    expect(typeof r).toBe('string');
    expect(r).toContain('CNY');
    expect(r).toContain('INR');
  });
});

describe('declareCostRecordCurrency (migration 708)', () => {
  it('raw material auto-derive: records the conversion it actually performed', () => {
    expect(
      declareCostRecordCurrency({
        declaredCurrency: 'USD',
        convertedFrom: { fromCurrency: 'INR', rateToStored: 0.011976 },
      }),
    ).toEqual({
      currency: 'USD',
      cost_currency_basis: 'converted',
      cost_currency_local: 'INR',
      cost_fx_rate_from_local: 0.011976,
    });
  });

  it('raw material hand-entered: declares nothing, because nothing is known', () => {
    expect(declareCostRecordCurrency({})).toEqual({
      currency: null,
      cost_currency_basis: 'legacy_unverified',
      cost_currency_local: null,
      cost_fx_rate_from_local: null,
    });
  });

  it('packaging: undeclared, and no currency invented for it', () => {
    const d = declareCostRecordCurrency({});
    expect(d.currency).toBeNull();
    expect(d.cost_currency_basis).toBe('legacy_unverified');
  });

  it('procured with a caller-declared currency: trusted, no conversion claimed', () => {
    expect(
      declareCostRecordCurrency({
        declaredCurrency: 'INR',
        storedCurrencyFallback: 'USD',
      }),
    ).toEqual({
      currency: 'INR',
      cost_currency_basis: 'local',
      cost_currency_local: 'INR',
      cost_fx_rate_from_local: null,
    });
  });

  it('procured without one: keeps USD in the column but marks it unverified', () => {
    expect(declareCostRecordCurrency({ storedCurrencyFallback: 'USD' })).toEqual({
      currency: 'USD',
      cost_currency_basis: 'legacy_unverified',
      cost_currency_local: null,
      cost_fx_rate_from_local: null,
    });
  });

  it('tooling: the hardcoded USD survives as a value, not as a claim', () => {
    const d = declareCostRecordCurrency({ storedCurrencyFallback: 'USD' });
    expect(d.currency).toBe('USD');
    expect(d.cost_currency_basis).toBe('legacy_unverified');
  });

  it('rejects anything that is not an ISO 4217 code as a declaration', () => {
    for (const bad of ['usd', 'RUPEE', '', '  ', 'US', 'USDD', null, undefined]) {
      const d = declareCostRecordCurrency({
        declaredCurrency: bad as string,
        storedCurrencyFallback: 'USD',
      });
      expect(d.cost_currency_basis).toBe('legacy_unverified');
      expect(d.cost_currency_local).toBeNull();
    }
  });

  it('will not claim a conversion it cannot describe', () => {
    for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const d = declareCostRecordCurrency({
        declaredCurrency: 'USD',
        convertedFrom: { fromCurrency: 'INR', rateToStored: rate },
      });
      expect(d.cost_currency_basis).toBe('local');
      expect(d.cost_fx_rate_from_local).toBeNull();
    }
  });

  it('never emits a row its own database constraint would reject', () => {
    const inputs = [
      {},
      { storedCurrencyFallback: 'USD' },
      { declaredCurrency: 'INR' },
      { declaredCurrency: 'INR', storedCurrencyFallback: 'USD' },
      {
        declaredCurrency: 'USD',
        convertedFrom: { fromCurrency: 'INR', rateToStored: 0.012 },
      },
      {
        declaredCurrency: 'USD',
        convertedFrom: { fromCurrency: 'inr', rateToStored: 0.012 },
      },
      {
        declaredCurrency: 'usd',
        convertedFrom: { fromCurrency: 'INR', rateToStored: 0.012 },
      },
      { convertedFrom: { fromCurrency: 'INR', rateToStored: 0.012 } },
    ];
    for (const input of inputs) {
      const d = declareCostRecordCurrency(
        input as Parameters<typeof declareCostRecordCurrency>[0],
      );
      if (d.cost_currency_basis === 'converted') {
        expect(d.cost_currency_local).not.toBeNull();
        expect(d.cost_fx_rate_from_local).not.toBeNull();
      }
      if (d.cost_currency_basis === 'local') {
        expect(d.cost_currency_local).not.toBeNull();
        expect(d.currency).toBe(d.cost_currency_local);
      }
      expect(['legacy_unverified', 'converted', 'local']).toContain(
        d.cost_currency_basis,
      );
    }
  });
});
