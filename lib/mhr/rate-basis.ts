import { formatPrice, formatRate } from '@/lib/mhr/hr-rates-display';

export interface Sourced {
  basis: string | null;
  source: string | null;
  asOf: string | null;
}

export interface MachineRateBasis {
  rated: boolean;
  machine: {
    id: string;
    name: string;
    machineClass: string | null;
    processGroup: string | null;
    location: string;
    wageGrade: string | null;
    operators: number | null;
    referencePriceUsd: number | null;
    lifeYears: number;
    footprintM2: number | null;
    ratedPowerKw: number | null;
  };
  region:
    | (Sourced & {
        region: string;
        name: string;
        cluster: string;
        isDefault: boolean;
        currency: string;
        electricityPerKwh: number;
        electricityBasis: string;
        electricitySource: string;
        rentPerM2Month: number;
        rentBasis: string;
        rentSource: string;
      })
    | null;
  parameters:
    | (Sourced & {
        capitalRatePct: number;
        maintenancePct: number;
        insurancePct: number;
        installationPct: number;
        importLandedPct: number;
        salvagePct: number;
        productiveHours: number;
        shopOverheadPct: number;
        spaceAllowance: number;
        baseFx: number;
      })
    | null;
  classEconomics:
    | (Sourced & {
        machineClass: string;
        priceBasis: string;
        priceLow: number | null;
        priceTypical: number | null;
        priceHigh: number | null;
        runningKwLow: number | null;
        runningKwTypical: number | null;
        runningKwHigh: number | null;
        loadFactor: number;
        consumablesPerHour: number;
        energyInRate: boolean;
        footprintM2: number | null;
        labourGrade: number | null;
        placement?: 'rank' | 'price';
        machinesInClass: number;
        placeInClass: number | null;
      })
    | null;
  rate: {
    currency: string;
    machinePrice: number;
    directRate: number;
    indirectRate: number;
    machineRate: number;
    labourRate: number | null;
    components: Record<string, number>;
    computedAt: string | null;
    localPerUsd: number | null;
  } | null;
  labour:
    | (Sourced & {
        wageGrade: number;
        role: string;
        grossPerMonth: number;
        burdenPct: number;
        hoursPerYear: number;
        ratePerHour: number;
      })
    | null;
  market:
    | (Sourced & {
        rateLow: number;
        rateTypical: number;
        rateHigh: number;
        marginPct: number;
      })
    | null;
}

export interface BasisLine {
  key: string;
  label: string;
  working: string;
  amount: number | null;
}

export interface BasisSource {
  label: string;
  value: string;
  how: string | null;
  source: string | null;
  asOf: string | null;
}

const HOW: Record<string, string> = {
  listed: 'Read on a price or tariff page',
  derived: 'Worked out from published figures',
  estimate: 'An estimate: no published figure was found',
};
export const basisWord = (basis: string | null | undefined): string | null =>
  basis ? (HOW[basis] ?? basis) : null;

const pct = (n: number) => `${String(n)}%`;
const hours = (n: number) => `${n.toLocaleString('en-IN')} h`;
const trim = (n: number, digits = 2) =>
  String(Math.round(n * 10 ** digits) / 10 ** digits);

export function priceWorking(basis: MachineRateBasis): string {
  const { classEconomics: c, parameters: p, machine, rate } = basis;
  if (!c || !p || !rate) return '';
  const code = rate.currency;
  if (c.priceBasis === 'imported') {
    return `Bought abroad: the reference price $${(machine.referencePriceUsd ?? 0).toLocaleString('en-US')} x ${trim(p.baseFx, 4)} x (1 + ${pct(p.importLandedPct)} duty and clearing)`;
  }
  const range = `${formatPrice(c.priceLow, code)} (smallest), ${formatPrice(c.priceTypical, code)} (typical), ${formatPrice(c.priceHigh, code)} (largest)`;
  if (c.placeInClass == null)
    return `The typical machine of its class. Indian price range: ${range}`;
  if (c.placement === 'price') {
    const where =
      c.placeInClass <= 0.5
        ? 'between the cheapest and the middle machine'
        : 'between the middle and the dearest machine';
    return `Its reference price ($${(machine.referencePriceUsd ?? 0).toLocaleString('en-US')}) lies ${where} of the ${String(c.machinesInClass)} of its class; its Indian price is read at the same place on the Indian price range: ${range}`;
  }
  const below = Math.round(c.placeInClass * (c.machinesInClass - 1));
  return `Its place among the ${String(c.machinesInClass)} machines of its class by reference price (${String(below)} are cheaper), read on the Indian price range: ${range}`;
}

export function machineRateLines(basis: MachineRateBasis): BasisLine[] {
  const { rate, parameters: p, classEconomics: c, region: r, machine } = basis;
  if (!rate || !p || !c || !r) return [];
  const code = rate.currency;
  const price = formatPrice(rate.machinePrice, code);
  const part = (key: string) => rate.components[key] ?? null;
  const tariff = r.electricityPerKwh;
  const energy = part('energy');
  const space = part('space');
  const runningKw = energy != null && tariff > 0 ? energy / tariff : null;
  const chargedM2 =
    space != null && r.rentPerM2Month > 0
      ? (space * p.productiveHours) / (r.rentPerM2Month * 12)
      : null;
  const ownFloor = machine.footprintM2 ?? c.footprintM2;
  const lines: BasisLine[] = [
    {
      key: 'depreciation',
      label: 'Depreciation',
      amount: part('depreciation'),
      working: `${price} + ${pct(p.installationPct)} installation, less ${pct(p.salvagePct)} resale value, over ${String(machine.lifeYears)} years and ${hours(p.productiveHours)} a year`,
    },
    {
      key: 'interest',
      label: 'Interest',
      amount: part('interest'),
      working: `${pct(p.capitalRatePct)} a year on the average money tied up in the machine, over ${hours(p.productiveHours)}`,
    },
    {
      key: 'maintenance',
      label: 'Maintenance',
      amount: part('maintenance'),
      working: `${pct(p.maintenancePct)} of ${price} a year, over ${hours(p.productiveHours)}`,
    },
    {
      key: 'insurance',
      label: 'Insurance',
      amount: part('insurance'),
      working: `${pct(p.insurancePct)} of ${price} a year, over ${hours(p.productiveHours)}`,
    },
    {
      key: 'space',
      label: 'Floor space',
      amount: space,
      working:
        chargedM2 != null && chargedM2 > 0
          ? `${trim(chargedM2, 1)} m² charged${ownFloor != null ? ` (the machine stands on ${trim(ownFloor, 1)} m², with room around it up to ${trim(p.spaceAllowance, 1)} times)` : ''} x ${formatPrice(r.rentPerM2Month, code)}/m² a month x 12, over ${hours(p.productiveHours)}`
          : 'No floor size is on file for the machine: nothing is charged',
    },
    {
      key: 'energy',
      label: 'Power',
      amount: energy,
      working: !c.energyInRate
        ? "Not in the hour rate: the cost engine charges this machine's energy by the kWh"
        : runningKw != null
          ? `${trim(runningKw, 2)} kW drawn while running x ${formatRate(tariff, code)}/kWh`
          : 'No running power is on file',
    },
    {
      key: 'consumables',
      label: 'Consumables',
      amount: part('consumables'),
      working:
        "What a machine of this class uses up by the hour besides electricity: coolant, oils, blades, assist gas or furnace fuel, as the class's source says",
    },
  ];
  return [
    ...lines,
    {
      key: 'direct',
      label: 'Direct rate',
      amount: rate.directRate,
      working: 'The seven parts above',
    },
    {
      key: 'indirect',
      label: 'Shop overhead',
      amount: rate.indirectRate,
      working: `${pct(p.shopOverheadPct)} of the direct rate`,
    },
    {
      key: 'machine',
      label: 'Machine hour rate (MHR)',
      amount: rate.machineRate,
      working: 'Direct rate + shop overhead. No operator in it',
    },
  ];
}

export function labourLine(basis: MachineRateBasis): BasisLine | null {
  const { labour, rate } = basis;
  if (!labour || !rate) return null;
  const perMonth = labour.hoursPerYear / 12;
  const onCosts =
    labour.burdenPct > 0 ? ` + ${pct(labour.burdenPct)} employer on-costs` : '';
  return {
    key: 'labour',
    label: 'Labour hour rate (LHR)',
    amount: labour.ratePerHour,
    working: `${labour.role}: ${formatPrice(labour.grossPerMonth, rate.currency)} a month${onCosts}, over ${trim(perMonth, 0)} paid hours a month`,
  };
}

export function marketCheck(
  basis: MachineRateBasis,
): { total: number; withMargin: number; verdict: 'within' | 'above' | 'below' } | null {
  const { rate, market, machine } = basis;
  if (rate?.labourRate == null) return null;
  const operators =
    machine.operators != null && machine.operators > 0 ? machine.operators : 1;
  const total = rate.machineRate + rate.labourRate * operators;
  if (!market) return null;
  const withMargin = total * (1 + market.marginPct / 100);
  return {
    total,
    withMargin,
    verdict:
      withMargin < market.rateLow
        ? 'below'
        : withMargin > market.rateHigh
          ? 'above'
          : 'within',
  };
}

export function basisSources(basis: MachineRateBasis): BasisSource[] {
  const { rate, classEconomics: c, region: r, parameters: p, labour, market } = basis;
  if (!rate || !c || !r || !p) return [];
  const code = rate.currency;
  const out: BasisSource[] = [
    {
      label: 'Machine price',
      value: formatPrice(rate.machinePrice, code),
      how: basisWord(c.basis),
      source: c.source,
      asOf: null,
    },
    {
      label: 'Power price',
      value: `${formatRate(r.electricityPerKwh, code)}/kWh`,
      how: basisWord(r.electricityBasis),
      source: r.electricitySource,
      asOf: r.asOf,
    },
    {
      label: 'Factory rent',
      value: `${formatPrice(r.rentPerM2Month, code)}/m² a month`,
      how: basisWord(r.rentBasis),
      source: r.rentSource,
      asOf: r.asOf,
    },
    {
      label: 'Hours, installation, interest, maintenance, overhead',
      value: `${hours(p.productiveHours)} a year`,
      how: null,
      source: p.source,
      asOf: p.asOf,
    },
  ];
  if (labour)
    out.push({
      label: 'Operator pay',
      value: `${formatPrice(labour.grossPerMonth, code)} a month`,
      how: basisWord(labour.basis),
      source: labour.source,
      asOf: labour.asOf,
    });
  if (market)
    out.push({
      label: 'What job shops ask',
      value: `${formatRate(market.rateLow, code)} to ${formatRate(market.rateHigh, code)} an hour`,
      how: basisWord(market.basis),
      source: market.source,
      asOf: market.asOf,
    });
  return out;
}
