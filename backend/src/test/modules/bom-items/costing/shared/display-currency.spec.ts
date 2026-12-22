import {
  USD_DISPLAY,
  costDisplayOf,
  displayCurrencyOf,
  factoryCurrencyOf,
  moneyIn,
  shownInAnotherCurrency,
} from '../../../../../modules/bom-items/costing/shared/core/display-currency';

const PER_USD: Record<string, number> = { USD: 1, INR: 80, EUR: 0.9 };
const rates = {
  convertStrict: (from: string, to: string): number => {
    const a = PER_USD[from],
      b = PER_USD[to];
    if (a === undefined || b === undefined) throw new Error(`no rate ${from} to ${to}`);
    return b / a;
  },
};
const snapshot = (
  factoryCurrency: string,
  scenarioCurrency: string,
  rate: number,
  more: object = {},
) => ({
  factoryCurrency,
  scenarioCurrency,
  rate,
  rateType: 'reference',
  rateDate: '2026-12-02',
  ...more,
});

describe('the currency a cost is shown in', () => {
  it("is the scenario's own, at the exact rate it keeps, where that rate was taken for the factory the part is made in", () => {
    expect(
      displayCurrencyOf({ fxSnapshot: snapshot('USD', 'INR', 89.92) }, 'USD', rates),
    ).toEqual({
      currency: 'INR',
      currencySymbol: '₹',
      rate: 89.92,
      usdToDisplayRate: 89.92,
    });
    const euros = displayCurrencyOf(
      { fxSnapshot: snapshot('INR', 'EUR', 0.0102) },
      'INR',
      rates,
    );
    expect(euros).toMatchObject({ currency: 'EUR', currencySymbol: '€', rate: 0.0102 });
    expect(euros.usdToDisplayRate).toBeCloseTo(80 * 0.0102, 12);
  });

  it("is the factory's own currency where no rate is on file, and where the rate on file is another factory currency's (never the dollar first)", () => {
    expect(displayCurrencyOf({}, 'USD', rates)).toEqual({
      currency: 'USD',
      currencySymbol: '$',
      rate: 1,
      usdToDisplayRate: 1,
    });
    expect(displayCurrencyOf(null, 'INR', rates)).toEqual({
      currency: 'INR',
      currencySymbol: '₹',
      rate: 1,
      usdToDisplayRate: 80,
    });
    expect(
      displayCurrencyOf({ fxSnapshot: snapshot('USD', 'INR', 89.92) }, 'INR', rates)
        .currency,
    ).toBe('INR');
  });

  it("names a factory's currency by its place, and prices a place the table does not name as Other", () => {
    expect(factoryCurrencyOf('India')).toBe('INR');
    expect(factoryCurrencyOf('USA')).toBe('USD');
    expect(factoryCurrencyOf('Atlantis')).toBe(factoryCurrencyOf('Other'));
  });
});

describe('how the stored cost table is shown', () => {
  it('is in dollars for a part with no place, one made where the dollar is the currency, or dollars chosen', () => {
    for (const scenario of [
      null,
      {},
      { scenarioCurrency: 'INR', fxSnapshot: snapshot('USD', 'INR', 89.92) },
      { location: 'USA' },
      { location: 'USA', scenarioCurrency: 'USD', fxSnapshot: snapshot('USD', 'USD', 1) },
    ]) {
      expect(shownInAnotherCurrency(scenario)).toBe(false);
      expect(costDisplayOf(scenario, rates)).toBe(USD_DISPLAY);
    }
  });

  it("is in the factory's own currency where none is chosen, or the rate on file was taken for another factory: rupees first for India", () => {
    const rupees = {
      currency: 'INR',
      symbol: '₹',
      fromUsd: 80,
      note: "1 USD = 80.00 INR, the organization's budget rate",
    };
    for (const scenario of [
      { location: 'India' },
      {
        location: 'India',
        scenarioCurrency: 'INR',
        fxSnapshot: snapshot('USD', 'INR', 89.92),
      },
    ]) {
      expect(shownInAnotherCurrency(scenario)).toBe(true);
      expect(costDisplayOf(scenario, rates)).toEqual(rupees);
    }
  });

  it('is in the chosen currency with what a dollar is in it, and says which rate that is', () => {
    const usa = {
      location: 'USA',
      scenarioCurrency: 'INR',
      fxSnapshot: snapshot('USD', 'INR', 89.92),
    };
    expect(shownInAnotherCurrency(usa)).toBe(true);
    expect(costDisplayOf(usa, rates)).toEqual({
      currency: 'INR',
      symbol: '₹',
      fromUsd: 89.92,
      note: '1 USD = 89.92 INR, the reference rate of 2026-12-02',
    });
    expect(
      costDisplayOf(
        {
          ...usa,
          fxSnapshot: snapshot('USD', 'INR', 85, { rateType: 'budget', rateDate: null }),
        },
        rates,
      ).note,
    ).toBe("1 USD = 85.00 INR, the organization's budget rate");
    expect(
      costDisplayOf(
        {
          ...usa,
          fxSnapshot: snapshot('USD', 'INR', 100, { rateType: 'custom', rateDate: null }),
        },
        rates,
      ).note,
    ).toBe('1 USD = 100.00 INR, a rate entered by hand');
    expect(
      costDisplayOf(
        {
          location: 'India',
          scenarioCurrency: 'INR',
          fxSnapshot: snapshot('INR', 'INR', 1),
        },
        rates,
      ),
    ).toEqual({
      currency: 'INR',
      symbol: '₹',
      fromUsd: 80,
      note: "1 USD = 80.00 INR, the organization's budget rate",
    });
    expect(
      costDisplayOf(
        {
          location: 'India',
          scenarioCurrency: 'EUR',
          fxSnapshot: snapshot('INR', 'EUR', 0.0102),
        },
        rates,
      ),
    ).toEqual({
      currency: 'EUR',
      symbol: '€',
      fromUsd: 80 * 0.0102,
      note: "1 USD = 0.816 EUR: the organization's budget rate to INR, then the reference rate of 2026-12-02 to EUR",
    });
  });

  it("writes money with the currency's sign, two decimals from one unit up and three below it, from the figure in USD", () => {
    const rupees = moneyIn({ currency: 'INR', symbol: '₹', fromUsd: 90, note: null }),
      dollars = moneyIn(USD_DISPLAY);
    expect(dollars(6.25)).toBe('$6.25');
    expect(dollars(0.0177)).toBe('$0.018');
    expect(dollars(0)).toBe('$0.00');
    expect(rupees(6.25)).toBe('₹562.50');
    expect(rupees(27_500)).toBe('₹2,475,000.00');
    expect(rupees(0.001)).toBe('₹0.090');
    expect(rupees('1.5')).toBe('₹135.00');
    for (const none of [null, undefined, '', 'n/a']) expect(rupees(none)).toBeNull();
  });
});
