import { describe, expect, it } from 'vitest';

import {
  basisSources,
  basisWord,
  labourLine,
  machineRateLines,
  marketCheck,
  priceWorking,
  type MachineRateBasis,
} from '@/lib/mhr/rate-basis';

const basis: MachineRateBasis = {
  rated: true,
  machine: {
    id: 'm1',
    name: 'Small lathe',
    machineClass: '2_axis_lathe',
    processGroup: 'Machining',
    location: 'India',
    wageGrade: '5 - Metal',
    operators: 1,
    referencePriceUsd: 84900,
    lifeYears: 10,
    footprintM2: 3.42,
    ratedPowerKw: 10.2,
  },
  region: {
    region: 'Maharashtra',
    name: 'Pune (Maharashtra)',
    cluster: 'Pune',
    isDefault: true,
    currency: 'INR',
    electricityPerKwh: 13.1,
    electricityBasis: 'listed',
    electricitySource: 'Tariff order',
    rentPerM2Month: 280,
    rentBasis: 'derived',
    rentSource: 'Shed listings',
    basis: null,
    source: null,
    asOf: '2026-12-08',
  },
  parameters: {
    capitalRatePct: 11,
    maintenancePct: 3,
    insurancePct: 0.3,
    installationPct: 5,
    importLandedPct: 11.5,
    salvagePct: 5,
    productiveHours: 5040,
    shopOverheadPct: 12,
    spaceAllowance: 2.5,
    baseFx: 92.6882,
    basis: null,
    source: 'A small job shop',
    asOf: '2026-12-09',
  },
  classEconomics: {
    machineClass: '2_axis_lathe',
    priceBasis: 'local_make',
    priceLow: 650000,
    priceTypical: 1750000,
    priceHigh: 9000000,
    runningKwLow: 2.5,
    runningKwTypical: 4.7,
    runningKwHigh: 10.7,
    loadFactor: 0.3,
    consumablesPerHour: 15,
    energyInRate: true,
    footprintM2: null,
    labourGrade: 3,
    machinesInClass: 24,
    placeInClass: 6 / 23,
    basis: 'listed',
    source: 'Turning centre listings',
    asOf: null,
  },
  rate: {
    currency: 'INR',
    machinePrice: 1223913.04,
    directRate: 115.44,
    indirectRate: 13.85,
    machineRate: 129.29,
    labourRate: 99.76,
    components: {
      depreciation: 24.22,
      interest: 14.73,
      maintenance: 7.29,
      insurance: 0.73,
      space: 5.69,
      energy: 47.79,
      consumables: 15,
    },
    computedAt: '2026-12-09T00:09:00+00:00',
    localPerUsd: 93.93,
  },
  labour: {
    wageGrade: 3,
    role: 'Operator of a CNC or gear machine',
    grossPerMonth: 20750,
    burdenPct: 0,
    hoursPerYear: 2496,
    ratePerHour: 99.76,
    basis: 'derived',
    source: 'Job ads',
    asOf: '2026-12-09',
  },
  market: {
    rateLow: 125,
    rateTypical: 325,
    rateHigh: 800,
    marginPct: 12,
    basis: 'listed',
    source: 'Job-work listings',
    asOf: '2026-12-09',
  },
};
function present<T>(value: T | null): T {
  if (value === null) throw new Error('the fixture has it');
  return value;
}
const rate = present(basis.rate);
const classEconomics = present(basis.classEconomics);
const labour = present(basis.labour);
const market = present(basis.market);
const line = (key: string, b: MachineRateBasis = basis) => {
  const found = machineRateLines(b).find((l) => l.key === key);
  if (!found) throw new Error(`no line ${key}`);
  return found;
};
const checked = (b: MachineRateBasis) => {
  const check = marketCheck(b);
  if (!check) throw new Error('no market check');
  return check;
};

describe('the working of a machine hour rate', () => {
  it('lists the seven parts, their sum, the overhead and the rate, with the stored amounts', () => {
    expect(machineRateLines(basis).map((l) => [l.key, l.amount])).toEqual([
      ['depreciation', 24.22],
      ['interest', 14.73],
      ['maintenance', 7.29],
      ['insurance', 0.73],
      ['space', 5.69],
      ['energy', 47.79],
      ['consumables', 15],
      ['direct', 115.44],
      ['indirect', 13.85],
      ['machine', 129.29],
    ]);
    const parts = machineRateLines(basis)
      .slice(0, 7)
      .reduce((sum, l) => sum + (l.amount ?? 0), 0);
    expect(parts).toBeCloseTo(115.44, 1);
  });

  it('says what each part is worked out from', () => {
    expect(line('depreciation').working).toBe(
      '₹12,23,913 + 5% installation, less 5% resale value, over 10 years and 5,040 h a year',
    );
    expect(line('interest').working).toBe(
      '11% a year on the average money tied up in the machine, over 5,040 h',
    );
    expect(line('maintenance').working).toBe('3% of ₹12,23,913 a year, over 5,040 h');
    expect(line('energy').working).toBe('3.65 kW drawn while running x ₹13.10/kWh');
    expect(line('space').working).toBe(
      '8.5 m² charged (the machine stands on 3.4 m², with room around it up to 2.5 times) x ₹280/m² a month x 12, over 5,040 h',
    );
    expect(line('indirect').working).toBe('12% of the direct rate');
    expect(line('machine').working).toMatch(/No operator in it/);
  });

  it('says so where a part is not charged', () => {
    const noFloor = {
      ...basis,
      rate: { ...rate, components: { ...rate.components, space: 0 } },
    };
    expect(line('space', noFloor).working).toBe(
      'No floor size is on file for the machine: nothing is charged',
    );
    const furnace = {
      ...basis,
      classEconomics: { ...classEconomics, energyInRate: false },
      rate: { ...rate, components: { ...rate.components, energy: 0 } },
    };
    expect(line('energy', furnace).working).toMatch(
      /charges this machine's energy by the kWh/,
    );
  });

  it('is empty for a machine that is not rated by region', () => {
    const unrated: MachineRateBasis = {
      ...basis,
      rated: false,
      region: null,
      parameters: null,
      classEconomics: null,
      rate: null,
      labour: null,
      market: null,
    };
    expect([
      machineRateLines(unrated),
      basisSources(unrated),
      labourLine(unrated),
      marketCheck(unrated),
      priceWorking(unrated),
    ]).toEqual([[], [], null, null, '']);
  });
});

describe('the price a rate starts from', () => {
  it("is read on the Indian range at the machine's place in its class", () => {
    expect(priceWorking(basis)).toBe(
      'Its place among the 24 machines of its class by reference price (6 are cheaper), read on the Indian price range: ₹6,50,000 (smallest), ₹17,50,000 (typical), ₹90,00,000 (largest)',
    );
  });

  it('says a machine of a class placed by price keeps its own size: where its reference price lies in the class', () => {
    const press = {
      ...basis,
      classEconomics: {
        ...classEconomics,
        placement: 'price' as const,
        machinesInClass: 81,
        placeInClass: 0.42,
      },
    };
    expect(priceWorking(press)).toBe(
      'Its reference price ($84,900) lies between the cheapest and the middle machine of the 81 of its class; its Indian price is read at the same place on the Indian price range: ₹6,50,000 (smallest), ₹17,50,000 (typical), ₹90,00,000 (largest)',
    );
    expect(
      priceWorking({
        ...press,
        classEconomics: { ...press.classEconomics, placeInClass: 0.8 },
      }),
    ).toMatch(/lies between the middle and the dearest machine of the 81 of its class/);
    expect(
      priceWorking({
        ...press,
        classEconomics: { ...press.classEconomics, placeInClass: null },
      }),
    ).toMatch(/^The typical machine of its class/);
  });

  it('is the typical machine for a class of one, and the reference price landed for a class bought abroad', () => {
    expect(
      priceWorking({
        ...basis,
        classEconomics: { ...classEconomics, placeInClass: null, machinesInClass: 1 },
      }),
    ).toMatch(/^The typical machine of its class\. Indian price range/);
    expect(
      priceWorking({
        ...basis,
        classEconomics: { ...classEconomics, priceBasis: 'imported' },
      }),
    ).toBe(
      'Bought abroad: the reference price $84,900 x 92.6882 x (1 + 11.5% duty and clearing)',
    );
  });
});

describe('the operator', () => {
  it('is the monthly pay over the paid hours', () => {
    expect(labourLine(basis)).toEqual({
      key: 'labour',
      label: 'Labour hour rate (LHR)',
      amount: 99.76,
      working:
        'Operator of a CNC or gear machine: ₹20,750 a month, over 208 paid hours a month',
    });
  });

  it('names employer on-costs where the region counts them', () => {
    expect(
      labourLine({ ...basis, labour: { ...labour, burdenPct: 35, hoursPerYear: 1850 } })
        ?.working,
    ).toBe(
      'Operator of a CNC or gear machine: ₹20,750 a month + 35% employer on-costs, over 154 paid hours a month',
    );
  });
});

describe('the check against the market', () => {
  it("sets machine and operator, with a job shop's margin, against what shops ask", () => {
    const check = checked(basis);
    expect(check.total).toBeCloseTo(229.05, 2);
    expect(check.withMargin).toBeCloseTo(256.54, 2);
    expect(check.verdict).toBe('within');
  });

  it("counts the machine's operators, and says above or below", () => {
    expect(
      checked({ ...basis, machine: { ...basis.machine, operators: 2 } }).total,
    ).toBeCloseTo(328.81, 2);
    expect(checked({ ...basis, market: { ...market, rateHigh: 200 } }).verdict).toBe(
      'above',
    );
    expect(checked({ ...basis, market: { ...market, rateLow: 300 } }).verdict).toBe(
      'below',
    );
  });

  it('is none where the class has no market range or the machine no labour rate', () => {
    expect(marketCheck({ ...basis, market: null })).toBeNull();
    expect(marketCheck({ ...basis, rate: { ...rate, labourRate: null } })).toBeNull();
  });
});

describe('where the figures come from', () => {
  it('lists every input with how it was found, its source and its date', () => {
    const sources = basisSources(basis);
    expect(sources.map((s) => s.label)).toEqual([
      'Machine price',
      'Power price',
      'Factory rent',
      'Hours, installation, interest, maintenance, overhead',
      'Operator pay',
      'What job shops ask',
    ]);
    expect(sources[0]).toEqual({
      label: 'Machine price',
      value: '₹12,23,913',
      how: 'Read on a price or tariff page',
      source: 'Turning centre listings',
      asOf: null,
    });
    expect(sources[1]).toMatchObject({
      value: '₹13.10/kWh',
      source: 'Tariff order',
      asOf: '2026-12-08',
    });
    expect(sources[2]).toMatchObject({
      value: '₹280/m² a month',
      how: 'Worked out from published figures',
    });
    expect(sources[4]).toMatchObject({ value: '₹20,750 a month', source: 'Job ads' });
  });

  it('leaves out the operator and the market where there is none', () => {
    expect(
      basisSources({ ...basis, labour: null, market: null }).map((s) => s.label),
    ).toEqual([
      'Machine price',
      'Power price',
      'Factory rent',
      'Hours, installation, interest, maintenance, overhead',
    ]);
  });

  it('puts the way a figure was found in words', () => {
    expect([basisWord('estimate'), basisWord('other'), basisWord(null)]).toEqual([
      'An estimate: no published figure was found',
      'other',
      null,
    ]);
  });
});
