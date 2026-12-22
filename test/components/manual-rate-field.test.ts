import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  ManualRateField,
  isOwnRate,
  typedRateUsd,
} from '@/components/features/process-planning/ManualRateField';

const field = (ownRateUsd: number | null) =>
  renderToStaticMarkup(
    createElement(ManualRateField, {
      name: 'machine rate',
      hrRateUsd: 0.0925,
      ownRateUsd,
      onChange: () => undefined,
      currencySymbol: '₹',
      conversionRate: 92,
    }),
  );

describe('an hourly rate of a cost line, with a pencil', () => {
  it("shows the rate HR Rates gives in the line's currency, with a pencil that names what it edits", () => {
    const markup = field(null);
    expect(markup).toContain('₹8.51/hr');
    expect(markup).toContain('aria-label="Edit the machine rate"');
    expect(markup).not.toContain('Use the HR rate');
  });

  it("shows the person's own rate as the rate, with HR Rates' beside it and the way back to it", () => {
    const markup = field(0.25);
    expect(markup).toContain('₹23.00/hr');
    expect(markup).toContain('yours · HR Rates ₹8.51/hr');
    expect(markup).toContain('Use the HR rate');
  });

  it('reads what is typed in the currency shown as the rate the cost is worked out in', () => {
    expect(typedRateUsd('23', 92)).toBeCloseTo(0.25, 10);
    expect(typedRateUsd('1,150.50', 92)).toBeCloseTo(1150.5 / 92, 10);
    expect(typedRateUsd('', 92)).toBeNull();
    expect(typedRateUsd('0', 92)).toBeNull();
    expect(typedRateUsd('-4', 92)).toBeNull();
    expect(typedRateUsd('abc', 92)).toBeNull();
  });

  it("takes a saved rate for the person's own only when it is not the machine's HR rate", () => {
    expect(isOwnRate(0.25, 0.0925)).toBe(true);
    expect(isOwnRate(0.0925, 0.0925)).toBe(false);
    expect(isOwnRate(0.09250001, 0.0925)).toBe(false);
    expect(isOwnRate(0, 0.0925)).toBe(false);
    expect(isOwnRate(null, 0.0925)).toBe(false);
    expect(isOwnRate(0.25, 0)).toBe(false);
  });
});
