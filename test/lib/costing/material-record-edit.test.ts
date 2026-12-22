import { describe, expect, it } from 'vitest';

import {
  fieldsOfRecord,
  pricesDiffer,
  rateFromDisplay,
  rateInDisplay,
  unitCostInUseUsd,
} from '@/lib/costing/material-record-edit';

describe('opening a saved material record to edit it', () => {
  it('starts from every figure the record holds, its reclaim rate and its unit cost among them', () => {
    expect(
      fieldsOfRecord({
        scrap: 69.6,
        overhead: 2,
        unitCost: 4.9959,
        reclaimRate: 0.4272,
        quarter: 'q3',
      }),
    ).toEqual({
      scrap: 69.6,
      overhead: 2,
      unitCostUsd: 4.9959,
      reclaimRateUsd: 0.4272,
      quarter: 'q3',
      priceIsTheRecords: true,
      grossIsTyped: false,
      grossTypedReason: '',
    });
  });

  it('a record saved with no price has none of its own to cost at, and one with no reclaim starts at zero', () => {
    expect(fieldsOfRecord({ unitCost: 0 })).toMatchObject({
      unitCostUsd: 0,
      priceIsTheRecords: false,
      reclaimRateUsd: 0,
      scrap: 0,
      overhead: 0,
      quarter: 'q1',
    });
    expect(fieldsOfRecord({ unitCost: null, reclaimRate: null }).priceIsTheRecords).toBe(
      false,
    );
  });

  it('a gross usage typed by hand comes back as typed, with its reason: the calculated one is not written over it', () => {
    expect(
      fieldsOfRecord({
        grossUsageIsOverridden: true,
        grossUsageOverrideReason: 'customer-supplied billet',
      }),
    ).toMatchObject({
      grossIsTyped: true,
      grossTypedReason: 'customer-supplied billet',
    });
    expect(fieldsOfRecord({ grossUsageIsOverridden: true })).toMatchObject({
      grossIsTyped: true,
      grossTypedReason: '',
    });
    expect(
      fieldsOfRecord({ grossUsageIsOverridden: false, grossUsageOverrideReason: 'old' }),
    ).toMatchObject({ grossIsTyped: false, grossTypedReason: '' });
  });

  it("is costed at the record's own price, not the material database's, until a material is chosen or a price typed", () => {
    expect(unitCostInUseUsd({ recordUsd: 4.9959, databaseUsd: 4.64, typedUsd: 0 })).toBe(
      4.9959,
    );
    expect(unitCostInUseUsd({ recordUsd: 0, databaseUsd: 4.64, typedUsd: 0 })).toBe(4.64);
    expect(unitCostInUseUsd({ recordUsd: 0, databaseUsd: 0, typedUsd: 3.1 })).toBe(3.1);
    expect(unitCostInUseUsd({ recordUsd: 0, databaseUsd: 0, typedUsd: 0 })).toBe(0);
  });
});

describe('a rate kept in USD, typed and shown in the currency the cost is shown in', () => {
  const INR = 93.9129;

  it('reads back as it was typed', () => {
    for (const typed of [40.115, 40.1, 0.5, 12, 1234.5678]) {
      expect(rateInDisplay(rateFromDisplay(typed, INR), INR)).toBe(typed);
    }
  });

  it("a record's reclaim rate of 0.4272 USD per kg is 40.12 rupees per kg at 93.9129", () => {
    expect(rateInDisplay(0.4272, INR)).toBeCloseTo(40.1196, 4);
    expect(rateFromDisplay(40.1196, INR)).toBeCloseTo(0.4272, 6);
  });

  it('in dollars the rate is the figure itself', () => {
    expect(rateInDisplay(0.3, 1)).toBe(0.3);
    expect(rateFromDisplay(0.3, 1)).toBe(0.3);
  });
});

describe('two prices differ', () => {
  it('when they are more than half a percent apart, not by the rounding of a shown price', () => {
    expect(pricesDiffer(4.9959, 4.64)).toBe(true);
    expect(pricesDiffer(4.64, 4.6401)).toBe(false);
    expect(pricesDiffer(0, 4.64)).toBe(false);
  });
});
