import { describe, expect, it } from 'vitest';

import {
  dayOf,
  indiaPriceProvenance,
  monthOf,
  shownPrice,
  stockLocationOf,
} from '../../lib/raw-materials/price-display';

describe('the price a region shows', () => {
  it('shows India in rupees first, with the stored dollars beside it', () => {
    expect(shownPrice(4.6392, 'india', 93.93)).toEqual({
      primary: '₹435.76',
      secondary: '$4.64',
    });
    expect(shownPrice(1500, 'india', 90)?.primary).toBe('₹1,35,000.00');
  });

  it('shows dollars alone for India when no rupee rate is on file: never a guessed conversion', () => {
    expect(shownPrice(4.6392, 'india', null)).toEqual({
      primary: '$4.64',
      secondary: null,
    });
    expect(shownPrice(4.6392, 'india', 0)).toEqual({ primary: '$4.64', secondary: null });
  });

  it('shows the other regions in the dollars the price is stored in', () => {
    expect(shownPrice(7.438, 'usa', 93.93)).toEqual({
      primary: '$7.44',
      secondary: null,
    });
    expect(shownPrice(7.438, 'usa', 93.93, 3)?.primary).toBe('$7.438');
    expect(shownPrice(2.1, 'china', 93.93)).toEqual({
      primary: '$2.10',
      secondary: null,
    });
  });

  it('is nothing when there is no price', () => {
    expect(shownPrice(undefined, 'india', 93.93)).toBeNull();
    expect(shownPrice(0, 'usa', 93.93)).toBeNull();
  });
});

describe('where stock-form prices are kept', () => {
  it('is India and the USA only', () => {
    expect(stockLocationOf('india')).toBe('India');
    expect(stockLocationOf('usa')).toBe('USA');
    expect(stockLocationOf('china')).toBeNull();
    expect(stockLocationOf('w_europe')).toBeNull();
  });
});

describe('what the India price says about itself', () => {
  it('names the kind and the month, and tells the whole story on hover', () => {
    const provenance = indiaPriceProvenance({
      costIndiaKind: 'estimated_regional',
      costIndiaConfidence: 'derived',
      costIndiaAsOf: '2026-11-01',
      costIndiaSource:
        'Researched 8 Dec 2026, moved by Aluminium, LME (World Bank) to Nov 2026',
      costIndiaStaleSince: null,
    });
    expect(provenance).toEqual({
      line: 'Estimated regional price · Nov 2026',
      detail:
        'Estimated regional price (worked out from related prices). Researched 8 Dec 2026, moved by Aluminium, LME (World Bank) to Nov 2026',
      stale: null,
    });
  });

  it('says since when a price is stale', () => {
    expect(
      indiaPriceProvenance({
        costIndiaKind: 'estimated_regional',
        costIndiaAsOf: '2026-11-01',
        costIndiaStaleSince: '2027-01-15',
      })?.stale,
    ).toBe('Stale since 15 Jan 2027');
  });

  it('is nothing for a price with nothing recorded (entered by hand, or another kind of row)', () => {
    expect(indiaPriceProvenance({})).toBeNull();
    expect(
      indiaPriceProvenance({ costIndiaKind: null, costIndiaAsOf: '2026-11-01' }),
    ).toBeNull();
  });
});

describe('dates', () => {
  it('reads a month and a day, and nothing from what is not a date', () => {
    expect(monthOf('2026-11-01')).toBe('Nov 2026');
    expect(dayOf('2026-12-08')).toBe('8 Dec 2026');
    expect(monthOf(null)).toBeNull();
    expect(monthOf('soon')).toBeNull();
    expect(dayOf('2026-13-01')).toBeNull();
  });
});
