import { describe, expect, it } from 'vitest';

import {
  componentsLine,
  dayLabel,
  formatPrice,
  formatRate,
  median,
  processGroupToOpenOn,
  regionToShow,
  shownAmount,
  shownRates,
  storedLocalPerUsd,
  usdFromAmount,
  symbolOf,
  typicalHourWithOperator,
  type CostRegion,
  type MachineRegionRate,
  type RateRecord,
} from '@/lib/mhr/hr-rates-display';

const record: RateRecord = {
  id: 'm1',
  mhrUsdPerHour: 4,
  calculations: { totalMachineHourRate: 4 },
  directOverheadRate: 3.5,
  indirectOverheadRate: 0.5,
  usdLhrTotal: 2,
  machinePriceUsd: 100000,
};

const regionRate: MachineRegionRate = {
  machineId: 'm1',
  region: 'East',
  currency: 'INR',
  machinePrice: 2900000,
  directRate: 300,
  indirectRate: 36,
  machineRate: 336,
  labourRate: 210,
  components: { energy: 68, depreciation: 98, space: 16 },
  localPerUsd: 96,
};

describe('a machine rated by region', () => {
  it("shows the region's own figures in the local currency", () => {
    const shown = shownRates(record, {
      display: 'local',
      localCode: 'INR',
      localPerUsd: 90,
      regionRate,
    });
    expect(shown).toMatchObject({
      direct: 300,
      indirect: 36,
      machine: 336,
      labour: 210,
      price: 2900000,
      basis: 'region',
      machineIsReference: false,
    });
    expect(shown.components).toEqual({ energy: 68, depreciation: 98, space: 16 });
  });

  it("shows dollars at the rate its stored figures were worked out at, not the day's rate", () => {
    const shown = shownRates(record, {
      display: 'usd',
      localCode: 'INR',
      localPerUsd: 90,
      regionRate,
    });
    expect(shown.machine).toBeCloseTo(3.5, 10);
    expect(shown.labour).toBeCloseTo(2.1875, 10);
    expect(shown.components?.energy).toBeCloseTo(68 / 96, 10);
  });

  it("uses the day's rate when the machine holds none, and shows nothing when there is no rate at all", () => {
    const noStored = { ...regionRate, localPerUsd: null };
    expect(
      shownRates(record, {
        display: 'usd',
        localCode: 'INR',
        localPerUsd: 84,
        regionRate: noStored,
      }).machine,
    ).toBeCloseTo(4, 10);
    const none = shownRates(record, {
      display: 'usd',
      localCode: 'INR',
      localPerUsd: undefined,
      regionRate: noStored,
    });
    expect([none.machine, none.labour, none.price, none.components]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('has no labour figure where the region has none', () => {
    expect(
      shownRates(record, {
        display: 'local',
        localCode: 'INR',
        localPerUsd: 90,
        regionRate: { ...regionRate, labourRate: null },
      }).labour,
    ).toBeNull();
  });
});

describe('a machine with stored figures only', () => {
  it('shows the stored dollars as they are', () => {
    expect(
      shownRates(record, { display: 'usd', localCode: 'INR', localPerUsd: 90 }),
    ).toMatchObject({
      direct: 3.5,
      indirect: 0.5,
      machine: 4,
      labour: 2,
      price: 100000,
      basis: 'stored',
    });
  });

  it("converts them at the day's rate for the local currency, and shows nothing while the rate loads", () => {
    expect(
      shownRates(record, { display: 'local', localCode: 'INR', localPerUsd: 90 }),
    ).toMatchObject({
      direct: 315,
      indirect: 45,
      machine: 360,
      labour: 180,
      price: 9000000,
    });
    expect(
      shownRates(record, { display: 'local', localCode: 'INR', localPerUsd: undefined }),
    ).toMatchObject({ direct: null, machine: null, labour: null, price: null });
  });

  it("needs no rate where the location's currency is the dollar", () => {
    expect(
      shownRates(record, { display: 'local', localCode: 'USD', localPerUsd: undefined })
        .machine,
    ).toBe(4);
  });

  it('keeps a hand-entered local rate local, and gives dollars only through a rate', () => {
    const handEntered: RateRecord = {
      id: 'm2',
      currency: 'INR',
      manualMHRValue: 5500,
      calculations: { totalMachineHourRate: 0 },
    };
    expect(
      shownRates(handEntered, { display: 'local', localCode: 'INR', localPerUsd: 90 })
        .machine,
    ).toBe(5500);
    expect(
      shownRates(handEntered, { display: 'usd', localCode: 'INR', localPerUsd: 100 })
        .machine,
    ).toBe(55);
    expect(
      shownRates(handEntered, {
        display: 'usd',
        localCode: 'INR',
        localPerUsd: undefined,
      }).machine,
    ).toBeNull();
    expect(
      shownRates(
        { ...handEntered, manualMHRValue: 12 },
        { display: 'usd', localCode: 'USD', localPerUsd: undefined },
      ).machine,
    ).toBe(12);
  });

  it('reads a stored total as dollars for a row stored in dollars, whatever the location', () => {
    for (const currency of ['USD', ' usd ', '', undefined]) {
      const totalOnly: RateRecord = {
        id: 'm4',
        currency,
        calculations: { totalMachineHourRate: 3 },
      };
      expect(
        shownRates(totalOnly, { display: 'usd', localCode: 'INR', localPerUsd: 90 })
          .machine,
      ).toBe(3);
      expect(
        shownRates(totalOnly, { display: 'local', localCode: 'INR', localPerUsd: 90 })
          .machine,
      ).toBe(270);
      expect(
        shownRates(totalOnly, {
          display: 'local',
          localCode: 'INR',
          localPerUsd: undefined,
        }).machine,
      ).toBeNull();
    }
  });

  it('shows the reference estimate, marked, for a machine with no rate of its own', () => {
    const estimateOnly: RateRecord = {
      id: 'm3',
      calculations: { totalMachineHourRate: 0 },
      calculatedMhrUsdHr: 7,
    };
    expect(
      shownRates(estimateOnly, { display: 'usd', localCode: 'INR', localPerUsd: 90 }),
    ).toMatchObject({ machine: 7, reference: 7, machineIsReference: true });
    expect(
      shownRates(estimateOnly, { display: 'local', localCode: 'INR', localPerUsd: 90 }),
    ).toMatchObject({ machine: 630, machineIsReference: true });
    expect(
      shownRates(
        { ...record, calculatedMhrUsdHr: 7 },
        { display: 'usd', localCode: 'INR', localPerUsd: 90 },
      ),
    ).toMatchObject({ machine: 4, reference: 7, machineIsReference: false });
  });
});

describe('the typical hour of a group', () => {
  const row = (
    machine: number | null,
    labour: number | null,
    operators?: number,
    machineIsReference = false,
  ) => ({
    record: {
      id: 'x',
      calculations: { totalMachineHourRate: 0 },
      operators,
    } as RateRecord,
    shown: {
      direct: null,
      indirect: null,
      machine,
      labour,
      price: null,
      reference: null,
      machineIsReference,
      basis: 'region' as const,
      components: null,
    },
  });

  it('is the middle machine with its labour', () => {
    expect(typicalHourWithOperator([row(100, 50), row(300, 50), row(200, 50)])).toBe(250);
    expect(typicalHourWithOperator([row(100, 50), row(200, 50)])).toBe(200);
  });

  it('counts the operators a machine names, one where it names none', () => {
    expect(typicalHourWithOperator([row(100, 50, 2)])).toBe(200);
    expect(typicalHourWithOperator([row(100, 50, 0)])).toBe(150);
  });

  it('leaves out machines without both figures or with only a reference estimate', () => {
    expect(
      typicalHourWithOperator([row(100, null), row(null, 50), row(999, 1, 1, true)]),
    ).toBeNull();
  });
});

describe('formatting', () => {
  it('groups rupees the Indian way and dollars the usual way', () => {
    expect(formatRate(1234567.5, 'INR')).toBe('₹12,34,567.50');
    expect(formatRate(1234.5, 'USD')).toBe('$1,234.50');
    expect(formatPrice(2900000, 'INR')).toBe('₹29,00,000');
    expect(formatPrice(250000.4, 'USD')).toBe('$250,000');
  });

  it('shows a dash for a missing figure', () => {
    expect([
      formatRate(null, 'INR'),
      formatPrice(null, 'USD'),
      formatRate(NaN, 'INR'),
    ]).toEqual(['-', '-', '-']);
  });

  it('uses the code where a currency has no common symbol', () => {
    expect(symbolOf('SEK')).toBe('SEK ');
    expect(symbolOf('SEK', 'kr')).toBe('kr');
    expect(formatRate(2, 'SEK')).toBe('SEK 2.00');
  });

  it('lists the parts of a rate in a fixed order', () => {
    expect(componentsLine({ energy: 68.12, depreciation: 97.76, other: 1 }, 'INR')).toBe(
      'Depreciation ₹97.76 · Energy ₹68.12 · Other ₹1.00',
    );
    expect(componentsLine(null, 'INR')).toBeNull();
    expect(componentsLine({}, 'INR')).toBeNull();
  });

  it('writes a date as a day', () => {
    expect(dayLabel('2026-12-09')).toBe('9 Dec 2026');
    expect([dayLabel(null), dayLabel('soon'), dayLabel('2026-13-01')]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe('the region to show', () => {
  const region = (name: string, isDefault = false): CostRegion => ({
    location: 'Testland',
    region: name,
    name,
    state: name,
    cluster: name,
    isDefault,
    currency: 'INR',
    electricityPerKwh: 1,
    rentPerM2Month: 1,
    asOf: null,
  });
  const regions = [region('North'), region('East', true), region('South')];

  it('is the one asked for, else the default, else the first, else none', () => {
    expect(regionToShow(regions, 'South')?.region).toBe('South');
    expect(regionToShow(regions, '')?.region).toBe('East');
    expect(regionToShow(regions, 'Elsewhere')?.region).toBe('East');
    expect(regionToShow([region('North'), region('South')], '')?.region).toBe('North');
    expect(regionToShow([], 'North')).toBeNull();
  });
});

describe('median', () => {
  it('is null for no numbers', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
  });
});

describe("the rate a machine's stored figures were worked out at", () => {
  it('is the one its specs name, for that currency only', () => {
    expect(storedLocalPerUsd({ rate_fx: 93.93, rate_currency: 'INR' }, 'INR')).toBe(
      93.93,
    );
    expect(storedLocalPerUsd({ rate_fx: '93.930000', rate_currency: 'INR' }, 'INR')).toBe(
      93.93,
    );
    expect(storedLocalPerUsd({ rate_fx: 93.93, rate_currency: 'INR' }, 'CNY')).toBeNull();
  });

  it('is nothing for a machine that names none, or an unusable one', () => {
    expect([
      storedLocalPerUsd(null, 'INR'),
      storedLocalPerUsd(undefined, 'INR'),
      storedLocalPerUsd({}, 'INR'),
      storedLocalPerUsd({ rate_fx: 93.93 }, 'INR'),
      storedLocalPerUsd({ rate_fx: 0, rate_currency: 'INR' }, 'INR'),
      storedLocalPerUsd({ rate_fx: 'x', rate_currency: 'INR' }, 'INR'),
    ]).toEqual([null, null, null, null, null, null]);
  });
});

describe('the rate a machine names, as the API sends it', () => {
  it('is read with the keys in camelCase too: the API rewrites every key, those inside specs as well', () => {
    expect(
      storedLocalPerUsd(
        { rateFx: 93.93, rateCurrency: 'INR', rateRegion: 'Maharashtra' },
        'INR',
      ),
    ).toBe(93.93);
    expect(storedLocalPerUsd({ rateFx: '93.930000', rateCurrency: 'INR' }, 'INR')).toBe(
      93.93,
    );
    expect(storedLocalPerUsd({ rateFx: 93.93, rateCurrency: 'INR' }, 'USD')).toBeNull();
    expect(storedLocalPerUsd({ rateFx: 93.93 }, 'INR')).toBeNull();
  });
});

describe('a money field in the currency the page shows', () => {
  it('shows the stored dollars in that currency, rounded for reading', () => {
    expect(shownAmount(2.2517, 93.93, 2)).toBe('211.5');
    expect(shownAmount(2.2374, 93.93, 2)).toBe('210.16');
    expect(shownAmount(101000, 93.93, 0)).toBe('9486930');
  });

  it('shows the stored figure as it is in dollars, and nothing for no amount', () => {
    expect(shownAmount(2.2517, 1, 2)).toBe('2.2517');
    expect([
      shownAmount(null, 93.93, 2),
      shownAmount(undefined, 1, 2),
      shownAmount(NaN, 93.93, 2),
    ]).toEqual(['', '', '']);
  });

  it('turns what is typed back into dollars', () => {
    expect(usdFromAmount('250', 93.93)).toBeCloseTo(250 / 93.93, 10);
    expect(usdFromAmount('12.5', 1)).toBe(12.5);
    expect(usdFromAmount('0', 93.93)).toBe(0);
  });

  it('gives no amount for a blank or unreadable text, and for no usable rate', () => {
    expect([
      usdFromAmount('', 93.93),
      usdFromAmount('  ', 93.93),
      usdFromAmount('abc', 93.93),
      usdFromAmount('250', 0),
      usdFromAmount('250', NaN),
    ]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('reads back what it shows: a typed rupee figure is shown as typed', () => {
    for (const typed of ['250', '211.5', '1500.75']) {
      expect(shownAmount(usdFromAmount(typed, 93.93), 93.93, 2)).toBe(typed);
    }
  });
});

describe('the process group the page opens on', () => {
  it('is Machining where every group is shown or Machining is among those shown', () => {
    expect(processGroupToOpenOn([])).toBe('Machining');
    expect(processGroupToOpenOn(['Sheet Metal', 'Machining'])).toBe('Machining');
  });

  it('is the first group shown where Machining is not', () => {
    expect(processGroupToOpenOn(['Forging', 'Sand Casting'])).toBe('Forging');
  });
});
