import { machineRateUsd } from '../../../../../../../modules/bom-items/costing/shared/capability/machine-selection/machine-rate-usd';
import { averageMachineRateUsd } from '../../../../../../../modules/costing/location-comparison.service';

describe("a machine's rate in dollars", () => {
  it('is the stored total of a reference machine, which is in dollars for every location', () => {
    expect(machineRateUsd({ total_machine_hour_rate: 19.72, currency: 'USD' })).toBe(
      19.72,
    );
    expect(machineRateUsd({ total_machine_hour_rate: '19.72' })).toBe(19.72);
    expect(
      machineRateUsd({
        total_machine_hour_rate: 19.72,
        mhr_usd_per_hour: null,
        currency: null,
      }),
    ).toBe(19.72);
  });

  it('is the dollar figure of a machine saved in another currency: its total is rupees, not dollars', () => {
    expect(
      machineRateUsd({
        total_machine_hour_rate: 1852.3,
        mhr_usd_per_hour: 19.72,
        currency: 'INR',
      }),
    ).toBe(19.72);
  });

  it('is no rate when a machine in another currency has no dollar figure: a rupee total is never charged as dollars', () => {
    expect(machineRateUsd({ total_machine_hour_rate: 1852.3, currency: 'INR' })).toBe(0);
    expect(
      machineRateUsd({
        total_machine_hour_rate: 1852.3,
        mhr_usd_per_hour: 0,
        currency: 'inr',
      }),
    ).toBe(0);
  });

  it("keeps each reader's own rule between the total and the manual value", () => {
    const row = { total_machine_hour_rate: 40, manual_mhr_value: 55, currency: 'USD' };
    expect(machineRateUsd(row)).toBe(40);
    expect(machineRateUsd({ ...row, total_machine_hour_rate: 0 })).toBe(55);
    expect(machineRateUsd({ ...row, is_manual_entry: true }, 'manual_when_flagged')).toBe(
      55,
    );
    expect(
      machineRateUsd({ ...row, is_manual_entry: false }, 'manual_when_flagged'),
    ).toBe(40);
    expect(machineRateUsd({ total_machine_hour_rate: -3, manual_mhr_value: null })).toBe(
      0,
    );
  });
});

describe('the machine rate a location comparison uses', () => {
  it("is the average of the machines' dollar rates: India is not divided by the rupee rate, and labour is not counted in", () => {
    const average = averageMachineRateUsd([
      {
        location: 'India',
        process_group: 'Machining',
        total_machine_hour_rate: 20,
        currency: 'USD',
      },
      {
        location: 'India',
        process_group: 'Machining',
        total_machine_hour_rate: 36,
        currency: 'USD',
      },
      {
        location: 'India',
        process_group: 'Machining',
        total_machine_hour_rate: 2630,
        mhr_usd_per_hour: 28,
        currency: 'INR',
      },
      {
        location: 'India',
        process_group: 'Machining',
        total_machine_hour_rate: 0,
        currency: 'USD',
      },
      {
        location: 'USA',
        process_group: 'Machining',
        total_machine_hour_rate: 49.4,
        currency: 'USD',
      },
      { location: null, process_group: 'Machining', total_machine_hour_rate: 10 },
    ]);
    expect(average.get('India||Machining')).toBeCloseTo(28, 9);
    expect(average.get('USA||Machining')).toBe(49.4);
    expect(average.size).toBe(2);
  });
});
