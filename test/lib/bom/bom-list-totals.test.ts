import { describe, expect, it } from 'vitest';

import { bomsTotalLabel, bomTotalCurrency, moneyOf } from '@/lib/bom/item-cost';

describe('BOM list totals', () => {
  it('writes a BOM total in the currency the server reports it in, to two decimals', () => {
    const bom = { totalCost: 496.72067415, totalCostCurrency: 'INR' };
    expect(moneyOf(bom.totalCost, bomTotalCurrency(bom))).toBe('₹496.72');
  });

  it('falls back to dollars for a total without a currency', () => {
    expect(moneyOf(1200, bomTotalCurrency({ totalCost: 1200 }))).toBe('$1,200.00');
  });

  it('sums one currency into one amount', () => {
    expect(
      bomsTotalLabel([
        { totalCost: 1000, totalCostCurrency: 'USD' },
        { totalCost: 200.5, totalCostCurrency: 'USD' },
      ]),
    ).toBe('$1,200.50');
  });

  it('never adds rupees to dollars: one sum per currency', () => {
    expect(
      bomsTotalLabel([
        { totalCost: 1200, totalCostCurrency: 'USD' },
        { totalCost: 496.72067415, totalCostCurrency: 'INR' },
        { totalCost: null, totalCostCurrency: 'USD' },
      ]),
    ).toBe('$1,200.00 + ₹496.72');
  });

  it('shows a dollar zero when no BOM has a total', () => {
    expect(bomsTotalLabel([{ totalCost: null }, {}])).toBe('$0.00');
  });
});
