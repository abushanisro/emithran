import {
  numberOrNull,
  toCostRegions,
  toMachineRegionRate,
} from '../../../modules/mhr/region-rates';

describe('cost regions of a location', () => {
  const regions = [
    {
      location: 'Testland',
      region: 'North',
      name: 'North',
      state: 'North',
      cluster: 'Alpha',
      is_default: false,
    },
    {
      location: 'Testland',
      region: 'East',
      name: 'East',
      state: 'East',
      cluster: 'Beta',
      is_default: true,
    },
    {
      location: 'Testland',
      region: 'Central',
      name: 'Central',
      state: 'Central',
      cluster: 'Gamma',
      is_default: false,
    },
  ];

  it('puts the default region first, then by name, with its inputs', () => {
    const out = toCostRegions(regions, [
      {
        region: 'East',
        currency: 'INR',
        electricity_per_kwh: '10.5000',
        rent_per_m2_month: 200,
        as_of: '2026-12-09',
      },
    ]);
    expect(out.map((r) => r.region)).toEqual(['East', 'Central', 'North']);
    expect(out[0]).toMatchObject({
      isDefault: true,
      currency: 'INR',
      electricityPerKwh: 10.5,
      rentPerM2Month: 200,
      asOf: '2026-12-09',
    });
  });

  it('leaves the inputs of a region without any blank, never zero', () => {
    const [, central] = toCostRegions(regions, []);
    expect(central).toMatchObject({
      currency: null,
      electricityPerKwh: null,
      rentPerM2Month: null,
      asOf: null,
    });
  });
});

describe('a machine rate in a region', () => {
  const row = {
    machine_id: 'm1',
    region: 'East',
    currency: 'INR',
    machine_price: '2900000.00',
    direct_rate: '300.00',
    indirect_rate: '36.00',
    machine_rate: '336.00',
    labour_rate: '210.00',
    components: { energy: '68.12', space: 16.26, note: 'x' },
    machine: { rate_fx: '95' },
  };

  it('reads the money as numbers and keeps the parts that are numbers', () => {
    expect(toMachineRegionRate(row)).toEqual({
      machineId: 'm1',
      region: 'East',
      currency: 'INR',
      machinePrice: 2900000,
      directRate: 300,
      indirectRate: 36,
      machineRate: 336,
      labourRate: 210,
      components: { energy: 68.12, space: 16.26 },
      localPerUsd: 95,
    });
  });

  it('reads the machine whether the relation comes as an object or a list', () => {
    expect(toMachineRegionRate({ ...row, machine: [{ rate_fx: 95 }] })?.localPerUsd).toBe(
      95,
    );
  });

  it('has no dollar rate when the machine holds none, and no labour when the grade has none', () => {
    const out = toMachineRegionRate({
      ...row,
      labour_rate: null,
      machine: { rate_fx: null },
    });
    expect(out?.localPerUsd).toBeNull();
    expect(out?.labourRate).toBeNull();
    expect(
      toMachineRegionRate({ ...row, machine: { rate_fx: '0' } })?.localPerUsd,
    ).toBeNull();
  });

  it('adds direct and indirect when the stored sum is missing', () => {
    expect(toMachineRegionRate({ ...row, machine_rate: null })?.machineRate).toBe(336);
  });

  it('leaves out a row whose money cannot be read', () => {
    expect(toMachineRegionRate({ ...row, direct_rate: 'abc' })).toBeNull();
    expect(toMachineRegionRate({ ...row, machine_price: null })).toBeNull();
  });
});

describe('numberOrNull', () => {
  it('is null for blank, missing and not-a-number', () => {
    expect([
      numberOrNull(null),
      numberOrNull(undefined),
      numberOrNull(''),
      numberOrNull('x'),
      numberOrNull(NaN),
    ]).toEqual([null, null, null, null, null]);
    expect(numberOrNull('0')).toBe(0);
  });
});
