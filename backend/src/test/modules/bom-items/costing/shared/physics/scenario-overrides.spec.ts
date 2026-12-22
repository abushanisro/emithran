import {
  resolveEffective,
  resolveEffectiveSheetThicknessMm,
  resolveScenarioCurrency,
  resolveScenarioFxSnapshot,
  resolveScenarioAskPrice,
  resolveScenarioBatchSize,
  resolveScenarioLocation,
  resolveScenarioProductionLifeYears,
  resolveScenarioStockForm,
  resolveScenarioStockAllowanceMm,
  resolveScenarioStockSnap,
  resolveScenarioStockRemnantMm,
  resolveScenarioStockScrapCredit,
  resolveScenarioMoldingRoute,
  MOLDING_ROUTE_KEY,
} from '../../../../../../modules/bom-items/costing/shared/physics/scenario-overrides';

describe('resolveEffective', () => {
  it('prefers the override when present', () => {
    expect(resolveEffective(2, 1.5, 0)).toBe(2);
  });
  it('falls through to the detected value when no override', () => {
    expect(resolveEffective(null, 1.5, 0)).toBe(1.5);
    expect(resolveEffective(undefined, 1.5, 0)).toBe(1.5);
  });
  it('falls through to the fallback when neither override nor detected value exist', () => {
    expect(resolveEffective(null, null, 3)).toBe(3);
    expect(resolveEffective(undefined, undefined, 3)).toBe(3);
  });
});

describe('resolveEffectiveSheetThicknessMm', () => {
  it('uses the manual override from scenarioOverrides when present', () => {
    expect(resolveEffectiveSheetThicknessMm({ sheetThicknessMm: 2 }, 1.5, 0)).toBe(2);
  });
  it('falls through to the real CAD-detected thickness when no override is set', () => {
    expect(resolveEffectiveSheetThicknessMm({}, 1.5, 0)).toBe(1.5);
    expect(resolveEffectiveSheetThicknessMm(undefined, 1.5, 0)).toBe(1.5);
    expect(resolveEffectiveSheetThicknessMm(null, 1.5, 0)).toBe(1.5);
  });
  it('falls through to the bom_items fallback column when neither an override nor CAD data exist', () => {
    expect(resolveEffectiveSheetThicknessMm({}, null, 3)).toBe(3);
    expect(resolveEffectiveSheetThicknessMm({}, undefined, 3)).toBe(3);
  });
  it('preserves an explicit CAD-detected 0 rather than treating it as absent (matches the original ?? chain)', () => {
    expect(resolveEffectiveSheetThicknessMm({}, 0, 3)).toBe(0);
  });
  it('ignores a non-numeric or non-positive override value rather than costing on garbage', () => {
    expect(
      resolveEffectiveSheetThicknessMm({ sheetThicknessMm: 'thick' as any }, 1.5, 0),
    ).toBe(1.5);
    expect(resolveEffectiveSheetThicknessMm({ sheetThicknessMm: -1 }, 1.5, 0)).toBe(1.5);
    expect(resolveEffectiveSheetThicknessMm({ sheetThicknessMm: 0 }, 1.5, 0)).toBe(1.5);
  });
});

describe('resolveScenarioCurrency', () => {
  it('reads a valid ISO 4217-shaped code', () => {
    expect(resolveScenarioCurrency({ scenarioCurrency: 'EUR' })).toBe('EUR');
  });
  it('returns null rather than guessing when unset, malformed, or lowercase', () => {
    expect(resolveScenarioCurrency(null)).toBeNull();
    expect(resolveScenarioCurrency({})).toBeNull();
    expect(resolveScenarioCurrency({ scenarioCurrency: 'eur' })).toBeNull();
    expect(resolveScenarioCurrency({ scenarioCurrency: 'EURO' })).toBeNull();
    expect(resolveScenarioCurrency({ scenarioCurrency: 123 as any })).toBeNull();
  });
});

describe('resolveScenarioFxSnapshot', () => {
  const WELL_FORMED = {
    factoryCurrency: 'INR',
    scenarioCurrency: 'USD',
    provider: 'frankfurter',
    source: 'ECB reference rates',
    rate: 0.012,
    rateDate: '2026-08-17',
    rateType: 'reference',
    retrievedAt: '2026-08-17T10:00:00Z',
  };

  it('parses a well-formed snapshot verbatim', () => {
    expect(resolveScenarioFxSnapshot({ fxSnapshot: WELL_FORMED })).toEqual(WELL_FORMED);
  });
  it('returns null rather than guessing when absent or malformed — never fabricates a rate', () => {
    expect(resolveScenarioFxSnapshot(null)).toBeNull();
    expect(resolveScenarioFxSnapshot({})).toBeNull();
    expect(resolveScenarioFxSnapshot({ fxSnapshot: 'not-an-object' })).toBeNull();
    expect(
      resolveScenarioFxSnapshot({ fxSnapshot: { ...WELL_FORMED, rate: -1 } }),
    ).toBeNull();
    expect(
      resolveScenarioFxSnapshot({ fxSnapshot: { ...WELL_FORMED, rate: 'fast' } }),
    ).toBeNull();
    expect(
      resolveScenarioFxSnapshot({ fxSnapshot: { scenarioCurrency: 'USD', rate: 1 } }),
    ).toBeNull();
  });
  it('defaults an unrecognized rateType to reference rather than throwing', () => {
    const result = resolveScenarioFxSnapshot({
      fxSnapshot: { ...WELL_FORMED, rateType: 'bogus' },
    });
    expect(result?.rateType).toBe('reference');
  });
  it("preserves a custom rate's reason", () => {
    const result = resolveScenarioFxSnapshot({
      fxSnapshot: {
        ...WELL_FORMED,
        rateType: 'custom',
        customReason: 'Contract-locked Q3 rate',
      },
    });
    expect(result?.rateType).toBe('custom');
    expect(result?.customReason).toBe('Contract-locked Q3 rate');
  });
});

describe('resolveScenarioAskPrice', () => {
  it('parses a well-formed ask price', () => {
    expect(
      resolveScenarioAskPrice({ askPrice: { amount: 12.5, currency: 'USD' } }),
    ).toEqual({ amount: 12.5, currency: 'USD' });
  });
  it('returns null rather than guessing when absent or malformed', () => {
    expect(resolveScenarioAskPrice(null)).toBeNull();
    expect(resolveScenarioAskPrice({})).toBeNull();
    expect(
      resolveScenarioAskPrice({ askPrice: { amount: -1, currency: 'USD' } }),
    ).toBeNull();
    expect(
      resolveScenarioAskPrice({ askPrice: { amount: 'lots', currency: 'USD' } }),
    ).toBeNull();
    expect(resolveScenarioAskPrice({ askPrice: { amount: 12.5 } })).toBeNull();
  });
  it('allows a zero ask price (not yet quoted) without treating it as absent', () => {
    expect(resolveScenarioAskPrice({ askPrice: { amount: 0, currency: 'USD' } })).toEqual(
      { amount: 0, currency: 'USD' },
    );
  });
});

describe('resolveScenarioBatchSize', () => {
  it('reads a persisted batch size', () => {
    expect(resolveScenarioBatchSize({ batchSize: 100000 })).toBe(100000);
  });
  it('returns null when unset, so the resolver decides — never a built-in fallback', () => {
    expect(resolveScenarioBatchSize({})).toBeNull();
    expect(resolveScenarioBatchSize(undefined)).toBeNull();
    expect(resolveScenarioBatchSize(null)).toBeNull();
  });
  it('ignores a non-numeric or sub-1 value rather than costing on garbage', () => {
    expect(resolveScenarioBatchSize({ batchSize: 'lots' as any })).toBeNull();
    expect(resolveScenarioBatchSize({ batchSize: 0 })).toBeNull();
    expect(resolveScenarioBatchSize({ batchSize: -10 })).toBeNull();
  });
  it('floors a fractional batch — parts are whole', () => {
    expect(resolveScenarioBatchSize({ batchSize: 250.7 })).toBe(250);
  });
});

describe('resolveScenarioLocation', () => {
  it('reads and trims a persisted location', () => {
    expect(resolveScenarioLocation({ location: ' India ' })).toBe('India');
  });
  it('returns null for absent or blank rather than defaulting to a country', () => {
    expect(resolveScenarioLocation({})).toBeNull();
    expect(resolveScenarioLocation({ location: '   ' })).toBeNull();
    expect(resolveScenarioLocation({ location: 42 as any })).toBeNull();
  });
});

describe('resolveScenarioProductionLifeYears', () => {
  it('reads a persisted production life', () => {
    expect(resolveScenarioProductionLifeYears({ productionLifeYears: 10 })).toBe(10);
  });
  it('returns null when unset, leaving the canonical default to the resolver', () => {
    expect(resolveScenarioProductionLifeYears({})).toBeNull();
    expect(resolveScenarioProductionLifeYears(null)).toBeNull();
  });
  it('ignores a non-positive or non-numeric value', () => {
    expect(resolveScenarioProductionLifeYears({ productionLifeYears: 0 })).toBeNull();
    expect(resolveScenarioProductionLifeYears({ productionLifeYears: -3 })).toBeNull();
    expect(
      resolveScenarioProductionLifeYears({ productionLifeYears: 'five' as any }),
    ).toBeNull();
  });
});

describe('resolveScenarioMoldingRoute', () => {
  it('is the route id kept under moldingRoute, and nothing when none is set', () => {
    expect(MOLDING_ROUTE_KEY).toBe('moldingRoute');
    expect(resolveScenarioMoldingRoute({ moldingRoute: 'im-vacuum-casting' })).toBe(
      'im-vacuum-casting',
    );
    expect(resolveScenarioMoldingRoute({ moldingRoute: '  im-standard-200t ' })).toBe(
      'im-standard-200t',
    );
    for (const none of [
      null,
      undefined,
      {},
      { moldingRoute: '' },
      { moldingRoute: '  ' },
      { moldingRoute: 3 },
      { moldingRoute: null },
    ]) {
      expect(resolveScenarioMoldingRoute(none as never)).toBeNull();
    }
  });
});

describe('resolveScenarioStockForm', () => {
  it('reads each real, sourced stock form the stock model can size', () => {
    expect(resolveScenarioStockForm({ stockForm: 'round_bar' })).toBe('round_bar');
    expect(resolveScenarioStockForm({ stockForm: 'hex_bar' })).toBe('hex_bar');
    expect(resolveScenarioStockForm({ stockForm: 'rectangular_bar' })).toBe(
      'rectangular_bar',
    );
    expect(resolveScenarioStockForm({ stockForm: 'billet' })).toBe('billet');
  });
  it('returns null when unset — "Let eMithran Decide", the existing auto-select behavior', () => {
    expect(resolveScenarioStockForm({})).toBeNull();
    expect(resolveScenarioStockForm(undefined)).toBeNull();
    expect(resolveScenarioStockForm(null)).toBeNull();
  });
  it('accepts every stock form the reference prices for machining stock (plate, square bar, round tube: sized from the preferred-size series)', () => {
    expect(resolveScenarioStockForm({ stockForm: 'plate' })).toBe('plate');
    expect(resolveScenarioStockForm({ stockForm: 'square_bar' })).toBe('square_bar');
    expect(resolveScenarioStockForm({ stockForm: 'round_tube' })).toBe('round_tube');
  });

  it('treats a value that is not a stock form as unset, never coercing it into one', () => {
    expect(resolveScenarioStockForm({ stockForm: 'i_beam' })).toBeNull();
    expect(resolveScenarioStockForm({ stockForm: 123 as any })).toBeNull();
  });
});

describe('the stock settings of a part machined from stock', () => {
  it('the stock on each side and the bar end are lengths of 0 or more: 0 is a choice (the stock as supplied, a bar used to its end), not "unset"', () => {
    expect(resolveScenarioStockAllowanceMm({ stockAllowanceMm: 1.5 })).toBe(1.5);
    expect(resolveScenarioStockAllowanceMm({ stockAllowanceMm: 0 })).toBe(0);
    expect(resolveScenarioStockRemnantMm({ stockRemnantMm: 100 })).toBe(100);
    expect(resolveScenarioStockRemnantMm({ stockRemnantMm: 0 })).toBe(0);
  });

  it('snapping to preferred sizes and the scrap credit are true or false', () => {
    expect(resolveScenarioStockSnap({ stockSnap: false })).toBe(false);
    expect(resolveScenarioStockSnap({ stockSnap: true })).toBe(true);
    expect(resolveScenarioStockScrapCredit({ stockScrapCredit: true })).toBe(true);
    expect(resolveScenarioStockScrapCredit({ stockScrapCredit: false })).toBe(false);
  });

  it("are null when unset, so the data's rule applies", () => {
    for (const read of [
      resolveScenarioStockAllowanceMm,
      resolveScenarioStockSnap,
      resolveScenarioStockRemnantMm,
      resolveScenarioStockScrapCredit,
    ]) {
      expect(read({})).toBeNull();
      expect(read(null)).toBeNull();
      expect(read(undefined)).toBeNull();
    }
  });

  it('a value of another kind is unset, never coerced: a negative or text length, a text or numeric flag', () => {
    expect(resolveScenarioStockAllowanceMm({ stockAllowanceMm: -1 })).toBeNull();
    expect(resolveScenarioStockAllowanceMm({ stockAllowanceMm: '2' as any })).toBeNull();
    expect(resolveScenarioStockAllowanceMm({ stockAllowanceMm: Number.NaN })).toBeNull();
    expect(resolveScenarioStockRemnantMm({ stockRemnantMm: -152.4 })).toBeNull();
    expect(resolveScenarioStockRemnantMm({ stockRemnantMm: Infinity })).toBeNull();
    expect(resolveScenarioStockSnap({ stockSnap: 'false' as any })).toBeNull();
    expect(resolveScenarioStockSnap({ stockSnap: 0 as any })).toBeNull();
    expect(
      resolveScenarioStockScrapCredit({ stockScrapCredit: 'yes' as any }),
    ).toBeNull();
  });
});
