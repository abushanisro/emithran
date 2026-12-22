import { describe, expect, it } from 'vitest';

import {
  grossForScrap,
  isStockDrivenBlank,
  scrapPctOf,
} from '@/lib/costing/material-usage';

const blank = (form: string, grossWeightKg: number, netWeightKg: number) =>
  ({ form, grossWeightKg, netWeightKg }) as Parameters<typeof isStockDrivenBlank>[0];

describe('isStockDrivenBlank', () => {
  it('a real bar or billet at least as heavy as the part drives Gross Usage', () => {
    expect(isStockDrivenBlank(blank('round_bar', 0.4, 0.13))).toBe(true);
    expect(isStockDrivenBlank(blank('billet', 1, 1))).toBe(true);
  });

  it('a blank lighter than the part, an unresolved weight, or a non-stock form does not', () => {
    expect(isStockDrivenBlank(blank('round_bar', 0.1, 0.13))).toBe(false);
    expect(isStockDrivenBlank(blank('round_bar', 0, 0.13))).toBe(false);
    expect(isStockDrivenBlank(blank('casting', 0.4, 0.13))).toBe(false);
    expect(isStockDrivenBlank(blank('sheet', 0.4, 0.13))).toBe(false);
    expect(isStockDrivenBlank(null)).toBe(false);
  });
});

describe('scrap and gross usage are one relation around the net usage', () => {
  it('the scrap is the share of the gross usage that is not in the part, to two places', () => {
    expect(scrapPctOf(437.4, 132.963)).toBe(69.6);
    expect(scrapPctOf(40, 12.5)).toBe(68.75);
    expect(scrapPctOf(36, 12.5)).toBe(65.28);
    expect(scrapPctOf(12.5, 12.5)).toBe(0);
    expect(scrapPctOf(0, 12.5)).toBeNull();
  });

  it('a scrap typed for a part is the gross usage that gives it: net / (1 - scrap)', () => {
    expect(grossForScrap(12.5, 68.75)).toBe(40);
    expect(grossForScrap(12.5, 50)).toBe(25);
    expect(grossForScrap(12.5, 0)).toBe(12.5);
    expect(grossForScrap(132.963, 60)).toBe(332.4075);
  });

  it('and reads back as the scrap that was typed', () => {
    for (const typed of [5, 12.5, 33.33, 50, 69.6, 90]) {
      expect(scrapPctOf(grossForScrap(132.963, typed) ?? 0, 132.963)).toBe(typed);
    }
  });

  it('there is no gross usage for a figure that is no share of a stock, or with no net usage', () => {
    expect(grossForScrap(12.5, 100)).toBeNull();
    expect(grossForScrap(12.5, 150)).toBeNull();
    expect(grossForScrap(12.5, -1)).toBeNull();
    expect(grossForScrap(0, 50)).toBeNull();
    expect(grossForScrap(12.5, Number.NaN)).toBeNull();
  });
});
