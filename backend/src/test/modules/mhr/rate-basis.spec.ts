import {
  gradeOf,
  placeByPrice,
  placeInClass,
  toRateBasisClass,
  toRateBasisLabour,
  toRateBasisMachine,
  toRateBasisMarket,
  toRateBasisParameters,
  toRateBasisRate,
  toRateBasisRegion,
  unratedBasis,
} from '../../../modules/mhr/rate-basis';

describe("a machine's place in its class", () => {
  it('is the share of the class priced below it, as the rate function takes it', () => {
    const prices = [100, 200, 300, 400, 500];
    expect([
      placeInClass(100, prices),
      placeInClass(300, prices),
      placeInClass(500, prices),
    ]).toEqual([0, 0.5, 1]);
    expect(placeInClass(200, [100, 200, 200, 400])).toBeCloseTo(1 / 3, 10);
  });

  it('is none for one machine, a class all at one price, and a machine with no price: the typical machine', () => {
    expect([
      placeInClass(100, [100]),
      placeInClass(100, [100, 100, 100]),
      placeInClass(null, [100, 200]),
      placeInClass(100, [100, 100, null]),
    ]).toEqual([null, null, null, null]);
  });

  it('counts a machine with no price as a member of the class, not as a cheaper one', () => {
    expect(placeInClass(200, [100, 200, null])).toBe(0.5);
  });
});

describe("a machine's place in a class placed by price", () => {
  const prices = [10, 30, 100, 300, 1000];

  it('is where its price lies between the cheapest and the middle, or the middle and the dearest, on a ratio scale', () => {
    expect([
      placeByPrice(10, prices),
      placeByPrice(100, prices),
      placeByPrice(1000, prices),
    ]).toEqual([0, 0.5, 1]);
    expect(placeByPrice(Math.sqrt(1000), prices)).toBeCloseTo(0.25, 10);
    expect(placeByPrice(Math.sqrt(100_000), prices)).toBeCloseTo(0.75, 10);
    expect(placeByPrice(30, prices)).toBeCloseTo((0.5 * Math.log(3)) / Math.log(10), 10);
  });

  it('takes the middle as the mean of the two middle prices of an even count, and leaves machines with no price out of the ends', () => {
    expect(placeByPrice(150, [100, 100, 200, 400])).toBe(0.5);
    expect(placeByPrice(400, [null, 0, 100, 200, 400])).toBe(1);
    expect(placeByPrice(100, [null, 0, 100, 200, 400])).toBe(0);
  });

  it('is none for a machine with no price and a class all at one price: the typical machine', () => {
    expect([
      placeByPrice(null, prices),
      placeByPrice(0, prices),
      placeByPrice(50, [50, 50]),
      placeByPrice(50, []),
    ]).toEqual([null, null, null, null]);
  });
});

describe('the wage grade a machine is given', () => {
  it('is the number it starts with', () => {
    expect([
      gradeOf('5 - Metal'),
      gradeOf(' 3 - Casting'),
      gradeOf('Metal'),
      gradeOf(null),
      gradeOf(4),
    ]).toEqual([5, 3, null, null, null]);
  });
});

describe('the facts of a rate, from their rows', () => {
  it('reads the machine: its life (10 years where the reference gives none) and the floor it stands on', () => {
    expect(
      toRateBasisMachine({
        id: 'm1',
        machine_name: 'Lathe',
        machine_class: '2_axis_lathe',
        process_group: 'Machining',
        location: 'India',
        wage_grade: '5 - Metal',
        operators: '1',
        machine_price_usd: '84900',
        machine_life_yr: null,
        machine_length_mm: '1900',
        machine_width_mm: 1800,
        machine_power_kw: 10.2,
      }),
    ).toEqual({
      id: 'm1',
      name: 'Lathe',
      machineClass: '2_axis_lathe',
      processGroup: 'Machining',
      location: 'India',
      wageGrade: '5 - Metal',
      operators: 1,
      referencePriceUsd: 84900,
      lifeYears: 10,
      footprintM2: 3.42,
      ratedPowerKw: 10.2,
    });
    const bare = toRateBasisMachine({
      id: 'm2',
      machine_name: 'Bench',
      location: 'India',
      commodity_code: 'Machining',
      machine_life_yr: 15,
    });
    expect(bare).toMatchObject({
      machineClass: null,
      processGroup: 'Machining',
      lifeYears: 15,
      footprintM2: null,
      referencePriceUsd: null,
      operators: null,
    });
  });

  it('reads the region with the source of its power price and rent', () => {
    expect(
      toRateBasisRegion(
        { region: 'East', name: 'East city', cluster: 'Beta', is_default: true },
        {
          currency: 'INR',
          electricity_per_kwh: '13.1000',
          electricity_basis: 'listed',
          electricity_source: 'Tariff order',
          rent_per_m2_month: '280.00',
          rent_basis: 'derived',
          rent_source: 'Listings',
          as_of: '2026-12-08',
        },
      ),
    ).toEqual({
      region: 'East',
      name: 'East city',
      cluster: 'Beta',
      isDefault: true,
      currency: 'INR',
      electricityPerKwh: 13.1,
      electricityBasis: 'listed',
      electricitySource: 'Tariff order',
      rentPerM2Month: 280,
      rentBasis: 'derived',
      rentSource: 'Listings',
      basis: null,
      source: null,
      asOf: '2026-12-08',
    });
  });

  it("takes the hours of the class where it has its own, else the location's", () => {
    const parameters = {
      capital_rate_pct: 11,
      maintenance_pct: 3,
      insurance_pct: '0.30',
      installation_pct: 5,
      import_landed_pct: 11.5,
      salvage_pct: 5,
      productive_hours: 5040,
      shop_overhead_pct: 12,
      space_allowance: 2.5,
      base_fx: '92.6882',
      source: 'A job shop',
      as_of: '2026-12-09',
    };
    expect(
      toRateBasisParameters(parameters, { productive_hours: null }).productiveHours,
    ).toBe(5040);
    expect(
      toRateBasisParameters(parameters, { productive_hours: '6000.00' }),
    ).toMatchObject({
      productiveHours: 6000,
      insurancePct: 0.3,
      baseFx: 92.6882,
      source: 'A job shop',
      asOf: '2026-12-09',
    });
    expect(toRateBasisParameters(parameters, null).productiveHours).toBe(5040);
  });

  it("reads the class with the machine's place in it; a column a database does not have yet takes its default", () => {
    const row = {
      machine_class: '2_axis_lathe',
      price_basis: 'local_make',
      price_low: 650000,
      price_typical: 1750000,
      price_high: 9000000,
      running_kw_low: 2.5,
      running_kw_typical: 4.7,
      running_kw_high: 10.7,
      load_factor: 0.3,
      consumables_per_hour: 15,
      basis: 'listed',
      source: 'Listings',
    };
    expect(toRateBasisClass(row, 200, [100, 200, 300])).toMatchObject({
      machinesInClass: 3,
      placeInClass: 0.5,
      energyInRate: true,
      footprintM2: null,
      labourGrade: null,
      basis: 'listed',
      source: 'Listings',
    });
    expect(
      toRateBasisClass(
        { ...row, energy_in_rate: false, footprint_m2: 27, labour_grade: 3 },
        200,
        [200],
      ),
    ).toMatchObject({
      energyInRate: false,
      footprintM2: 27,
      labourGrade: 3,
      placeInClass: null,
    });
  });

  it('places a machine by price where the class says so, and by rank where it says nothing', () => {
    const row = {
      machine_class: 'injection_molding',
      price_basis: 'local_make',
      price_low: 600000,
      price_typical: 4800000,
      price_high: 120000000,
      load_factor: 0.25,
      consumables_per_hour: 12,
    };
    expect(
      toRateBasisClass({ ...row, placement: 'price' }, 30, [10, 30, 100, 300, 1000]),
    ).toMatchObject({
      placement: 'price',
      machinesInClass: 5,
      placeInClass: (0.5 * Math.log(3)) / Math.log(10),
    });
    expect(toRateBasisClass(row, 30, [10, 30, 100, 300, 1000])).toMatchObject({
      placement: 'rank',
      placeInClass: 0.25,
    });
  });

  it('reads the stored rate with its parts, the labour and the market range', () => {
    expect(
      toRateBasisRate(
        {
          currency: 'INR',
          machine_price: '1223913.04',
          direct_rate: '115.44',
          indirect_rate: '13.85',
          machine_rate: '129.29',
          labour_rate: null,
          components: { energy: 47.79, space: '5.69', note: 'x' },
          computed_at: '2026-12-09T00:09:00+00:00',
        },
        93.93,
      ),
    ).toEqual({
      currency: 'INR',
      machinePrice: 1223913.04,
      directRate: 115.44,
      indirectRate: 13.85,
      machineRate: 129.29,
      labourRate: null,
      components: { energy: 47.79, space: 5.69 },
      computedAt: '2026-12-09T00:09:00+00:00',
      localPerUsd: 93.93,
    });
    expect(
      toRateBasisRate({ currency: 'INR', components: null }, 0).localPerUsd,
    ).toBeNull();
    expect(
      toRateBasisLabour({
        wage_grade: 3,
        role: 'CNC operator',
        gross_per_month: '20750.00',
        burden_pct: '0.00',
        productive_hours: '2496.00',
        rate_per_hour: '99.76',
        basis: 'derived',
        source: 'Job ads',
        as_of: '2026-12-09',
      }),
    ).toEqual({
      wageGrade: 3,
      role: 'CNC operator',
      grossPerMonth: 20750,
      burdenPct: 0,
      hoursPerYear: 2496,
      ratePerHour: 99.76,
      basis: 'derived',
      source: 'Job ads',
      asOf: '2026-12-09',
    });
    expect(
      toRateBasisMarket(
        {
          rate_low: 125,
          rate_typical: 325,
          rate_high: 800,
          basis: 'listed',
          source: 'Listings',
          as_of: '2026-12-09',
        },
        12,
      ),
    ).toEqual({
      rateLow: 125,
      rateTypical: 325,
      rateHigh: 800,
      marginPct: 12,
      basis: 'listed',
      source: 'Listings',
      asOf: '2026-12-09',
    });
  });

  it('gives a machine that is not rated its own facts and nothing else', () => {
    const machine = toRateBasisMachine({
      id: 'm3',
      machine_name: 'Own',
      location: 'India',
    });
    expect(unratedBasis(machine)).toEqual({
      rated: false,
      machine,
      region: null,
      parameters: null,
      classEconomics: null,
      rate: null,
      labour: null,
      market: null,
    });
  });
});
