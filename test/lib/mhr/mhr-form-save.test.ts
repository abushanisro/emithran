import { describe, expect, it } from 'vitest';

import { calculatorFieldsForSave } from '@/lib/mhr/mhr-form-save';

describe('the calculator figures a save sends', () => {
  it('sends none for a stored machine, so its own shifts, days and utilisation stay', () => {
    expect(calculatorFieldsForSave(false, 427.07)).toEqual({});
  });

  it('fills a new record with placeholders, the landed cost above zero', () => {
    const fields = calculatorFieldsForSave(true, 427.07);
    expect(fields).toMatchObject({
      shiftsPerDay: 1,
      hoursPerShift: 8,
      workingDaysPerYear: 250,
      capacityUtilizationRate: 85,
      landedMachineCost: 427.07,
      installationCostPercentage: 10,
      paybackPeriodYears: 10,
    });
    expect(Object.keys(fields)).toHaveLength(18);
    expect(calculatorFieldsForSave(true, 0)).toMatchObject({ landedMachineCost: 1 });
    expect(calculatorFieldsForSave(true, NaN)).toMatchObject({ landedMachineCost: 1 });
  });
});
