import { describe, it, expect } from 'vitest';

import {
  listedLocationPrices,
  materialUnitCostUsd,
  priceInDisplayCurrency,
  shownUnitPrice,
  storedPriceText,
  type MaterialPrices,
} from '@/lib/costing/material-location-price';

const SAMPLE_ALLOY: MaterialPrices = {
  unitCost: 2.5,
  cost: 2.5,
  costIndia: 2.5,
  costUsa: 3.1,
  costChina: 2.2,
  costGermany: 3.6,
  costMexico: 2.9,
};
const SAMPLE_RESIN: MaterialPrices = { unitCost: 1.8, cost: 1.8, costUsa: 1.9 };

const RUPEES_PER_DOLLAR = 80;

describe('materialUnitCostUsd — the price a location gives, USD per kg', () => {
  it('reads the India price as dollars, not rupees: it is the stored figure, and the rupee figure is that times the dollar rate', () => {
    const usdPerKg = materialUnitCostUsd(SAMPLE_ALLOY, 'India');
    expect(usdPerKg).toBe(2.5);
    expect(priceInDisplayCurrency(usdPerKg, RUPEES_PER_DOLLAR)).toBe(200);
  });

  it('reads every location from its own field, in dollars', () => {
    expect(materialUnitCostUsd(SAMPLE_ALLOY, 'USA')).toBe(3.1);
    expect(materialUnitCostUsd(SAMPLE_ALLOY, 'China')).toBe(2.2);
    expect(materialUnitCostUsd(SAMPLE_ALLOY, 'Germany')).toBe(3.6);
    expect(materialUnitCostUsd({ costFrance: 3.7 }, 'France')).toBe(3.7);
    expect(materialUnitCostUsd({ costWEurope: 3.8 }, 'W. Europe')).toBe(3.8);
    expect(materialUnitCostUsd({ costEEurope: 2.7 }, 'E. Europe')).toBe(2.7);
  });

  it('matches a location by what its name contains, as a saved record or a catalog row may spell it', () => {
    expect(materialUnitCostUsd(SAMPLE_ALLOY, 'United States')).toBe(3.1);
    expect(materialUnitCostUsd({ costWEurope: 3.8 }, 'Western Europe')).toBe(3.8);
    expect(materialUnitCostUsd({ costEEurope: 2.7 }, 'eastern europe')).toBe(2.7);
  });

  it('gives no price (0) for a location whose field is empty, never the price of another location', () => {
    expect(materialUnitCostUsd(SAMPLE_RESIN, 'India')).toBe(0);
    expect(materialUnitCostUsd(SAMPLE_RESIN, 'Germany')).toBe(0);
    expect(materialUnitCostUsd({ costIndia: 0, costUsa: 3.1 }, 'India')).toBe(0);
  });

  it('gives the general price for a location with no field of its own, the unit cost before the cost', () => {
    expect(materialUnitCostUsd(SAMPLE_RESIN, 'UK')).toBe(1.8);
    expect(materialUnitCostUsd(SAMPLE_RESIN, '')).toBe(1.8);
    expect(materialUnitCostUsd({ unitCost: 4.2, cost: 4.4 }, 'Vietnam')).toBe(4.2);
    expect(materialUnitCostUsd({ cost: 4.4 }, 'Vietnam')).toBe(4.4);
    expect(materialUnitCostUsd({}, 'Vietnam')).toBe(0);
  });

  it('keeps pricing Mexico at the general price, although its own price is listed', () => {
    expect(materialUnitCostUsd(SAMPLE_ALLOY, 'Mexico')).toBe(2.5);
  });

  it('gives no price without a material', () => {
    expect(materialUnitCostUsd(null, 'India')).toBe(0);
    expect(materialUnitCostUsd(undefined, 'India')).toBe(0);
  });

  it('is the figure that is saved: the stored dollars, whatever currency the part is shown in', () => {
    const saved = materialUnitCostUsd(SAMPLE_ALLOY, 'India');
    expect(saved).toBe(SAMPLE_ALLOY.costIndia);
    expect(priceInDisplayCurrency(saved, RUPEES_PER_DOLLAR)).toBe(200);
    expect(priceInDisplayCurrency(saved, 1)).toBe(2.5);
  });
});

describe('shownUnitPrice — the unit cost figure of the chosen location', () => {
  it('shows the price of the location, in dollars per kg', () => {
    expect(shownUnitPrice(SAMPLE_ALLOY, 'India')).toEqual({
      usdPerKg: 2.5,
      isLocationPrice: true,
    });
    expect(shownUnitPrice(SAMPLE_ALLOY, 'China')).toEqual({
      usdPerKg: 2.2,
      isLocationPrice: true,
    });
  });

  it("falls back to the general price for a location with no price, and says it is not that location's price", () => {
    expect(shownUnitPrice(SAMPLE_RESIN, 'Germany')).toEqual({
      usdPerKg: 1.8,
      isLocationPrice: false,
    });
  });

  it('shows the general price before a location is chosen', () => {
    expect(shownUnitPrice(SAMPLE_RESIN, '')).toEqual({
      usdPerKg: 1.8,
      isLocationPrice: false,
    });
  });

  it('takes the general price as the price of a location with no field of its own', () => {
    expect(shownUnitPrice(SAMPLE_RESIN, 'UK')).toEqual({
      usdPerKg: 1.8,
      isLocationPrice: true,
    });
  });

  it('shows nothing (0) for a material with no price at all', () => {
    expect(shownUnitPrice({}, 'India')).toEqual({ usdPerKg: 0, isLocationPrice: false });
  });
});

describe('listedLocationPrices — the prices to choose a location from', () => {
  it("lists the locations that have a price, in the dialog's order, each in dollars per kg", () => {
    expect(listedLocationPrices(SAMPLE_ALLOY)).toEqual([
      { label: 'India', usdPerKg: 2.5 },
      { label: 'USA', usdPerKg: 3.1 },
      { label: 'China', usdPerKg: 2.2 },
      { label: 'Germany', usdPerKg: 3.6 },
      { label: 'Mexico', usdPerKg: 2.9 },
    ]);
  });

  it('leaves out a location with no price or a zero price', () => {
    expect(listedLocationPrices({ costIndia: 0, costUsa: 1.9 })).toEqual([
      { label: 'USA', usdPerKg: 1.9 },
    ]);
    expect(listedLocationPrices({ unitCost: 1.8 })).toEqual([]);
  });

  it('converts every listed price by the one dollar rate, whichever location it is for', () => {
    const shown = listedLocationPrices(SAMPLE_ALLOY).map((p) => [
      p.label,
      priceInDisplayCurrency(p.usdPerKg, RUPEES_PER_DOLLAR),
    ]);
    expect(shown).toEqual([
      ['India', 200],
      ['USA', 248],
      ['China', 176],
      ['Germany', 288],
      ['Mexico', 232],
    ]);
  });
});

describe('priceInDisplayCurrency and storedPriceText — how a stored price is shown', () => {
  it('is the stored figure itself where the cost is shown in dollars', () => {
    expect(priceInDisplayCurrency(2.5, 1)).toBe(2.5);
  });

  it('is the stored figure times what one dollar is in the display currency', () => {
    expect(priceInDisplayCurrency(2.5, RUPEES_PER_DOLLAR)).toBe(200);
    expect(priceInDisplayCurrency(0, RUPEES_PER_DOLLAR)).toBe(0);
  });

  it('writes the stored figure as dollars per kg', () => {
    expect(storedPriceText(2.5)).toBe('$2.50 USD per kg');
    expect(storedPriceText(3.14159)).toBe('$3.14 USD per kg');
  });
});
