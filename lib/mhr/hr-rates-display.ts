export interface CostRegion {
  location: string;
  region: string;
  name: string;
  state: string;
  cluster: string;
  isDefault: boolean;
  currency: string | null;
  electricityPerKwh: number | null;
  rentPerM2Month: number | null;
  asOf: string | null;
}

export interface MachineRegionRate {
  machineId: string;
  region: string;
  currency: string;
  machinePrice: number;
  directRate: number;
  indirectRate: number;
  machineRate: number;
  labourRate: number | null;
  components: Record<string, number>;
  localPerUsd: number | null;
}

export interface RateRecord {
  id: string;
  currency?: string | undefined;
  mhrUsdPerHour?: number | undefined;
  manualMHRValue?: number | undefined;
  calculations: { totalMachineHourRate: number };
  directOverheadRate?: number | undefined;
  indirectOverheadRate?: number | undefined;
  usdLhrTotal?: number | undefined;
  machinePriceUsd?: number | undefined;
  calculatedMhrUsdHr?: number | undefined;
  operators?: number | undefined;
}

export type DisplayCurrency = 'local' | 'usd';

export interface ShownRates {
  direct: number | null;
  indirect: number | null;
  machine: number | null;
  labour: number | null;
  price: number | null;
  reference: number | null;
  machineIsReference: boolean;
  basis: 'region' | 'stored';
  components: Record<string, number> | null;
}

export interface ShowOptions {
  display: DisplayCurrency;
  localCode: string;
  localPerUsd: number | undefined;
  regionRate?: MachineRegionRate | undefined;
}

const scaled = (
  value: number | null | undefined,
  factor: number | null,
): number | null => (value == null || factor == null ? null : value * factor);

export function shownRates(record: RateRecord, options: ShowOptions): ShownRates {
  const { display, localCode, regionRate } = options;
  const localIsUsd = localCode === 'USD';
  const live = localIsUsd ? 1 : options.localPerUsd;

  if (regionRate) {
    const perUsd = regionRate.localPerUsd ?? live;
    const factor = display === 'local' ? 1 : perUsd ? 1 / perUsd : null;
    return {
      direct: scaled(regionRate.directRate, factor),
      indirect: scaled(regionRate.indirectRate, factor),
      machine: scaled(regionRate.machineRate, factor),
      labour: scaled(regionRate.labourRate, factor),
      price: scaled(regionRate.machinePrice, factor),
      reference: null,
      machineIsReference: false,
      basis: 'region',
      components:
        factor == null
          ? null
          : Object.fromEntries(
              Object.entries(regionRate.components).map(([part, value]) => [
                part,
                value * factor,
              ]),
            ),
    };
  }

  const toShown = display === 'usd' || localIsUsd ? 1 : (live ?? null);
  const storedOnly =
    record.mhrUsdPerHour == null
      ? (record.manualMHRValue ?? record.calculations.totalMachineHourRate) || null
      : null;
  const storedIsUsd =
    !record.currency?.trim() || record.currency.trim().toUpperCase() === 'USD';
  let machine: number | null;
  if (record.mhrUsdPerHour != null) machine = scaled(record.mhrUsdPerHour, toShown);
  else if (storedOnly == null) machine = null;
  else if (storedIsUsd) machine = scaled(storedOnly, toShown);
  else
    machine =
      display === 'local' || localIsUsd ? storedOnly : live ? storedOnly / live : null;
  const reference = scaled(record.calculatedMhrUsdHr, toShown);
  const machineIsReference =
    storedOnly == null && record.mhrUsdPerHour == null && reference != null;
  return {
    direct: scaled(record.directOverheadRate, toShown),
    indirect: scaled(record.indirectOverheadRate, toShown),
    machine: machineIsReference ? reference : machine,
    labour: scaled(record.usdLhrTotal, toShown),
    price: scaled(record.machinePriceUsd, toShown),
    reference,
    machineIsReference,
    basis: 'stored',
    components: null,
  };
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid];
  const lower = sorted[mid - 1];
  if (upper === undefined) return null;
  return sorted.length % 2 === 1 || lower === undefined ? upper : (lower + upper) / 2;
}

export function typicalHourWithOperator(
  rows: readonly { record: RateRecord; shown: ShownRates }[],
): number | null {
  const totals: number[] = [];
  for (const { record, shown } of rows) {
    if (shown.machine == null || shown.labour == null || shown.machineIsReference)
      continue;
    const operators =
      record.operators != null && record.operators > 0 ? record.operators : 1;
    totals.push(shown.machine + shown.labour * operators);
  }
  return median(totals);
}

const SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  CNY: '¥',
  JPY: '¥',
  MXN: 'MX$',
};

export function symbolOf(code: string, fallback?: string): string {
  return SYMBOLS[code] ?? fallback ?? `${code} `;
}

export function formatRate(
  value: number | null,
  code: string,
  symbol = symbolOf(code),
): string {
  if (value == null || !Number.isFinite(value)) return '-';
  return `${symbol}${value.toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatPrice(
  value: number | null,
  code: string,
  symbol = symbolOf(code),
): string {
  if (value == null || !Number.isFinite(value)) return '-';
  return `${symbol}${Math.round(value).toLocaleString(code === 'INR' ? 'en-IN' : 'en-US')}`;
}

const PART_ORDER = [
  'depreciation',
  'interest',
  'maintenance',
  'insurance',
  'space',
  'energy',
  'consumables',
];

export function componentsLine(
  components: Record<string, number> | null,
  code: string,
  symbol = symbolOf(code),
): string | null {
  if (!components) return null;
  const parts = Object.keys(components).sort((a, b) => {
    const ia = PART_ORDER.indexOf(a),
      ib = PART_ORDER.indexOf(b);
    return (
      (ia === -1 ? PART_ORDER.length : ia) - (ib === -1 ? PART_ORDER.length : ib) ||
      a.localeCompare(b)
    );
  });
  if (parts.length === 0) return null;
  return parts
    .map(
      (part) =>
        `${part.charAt(0).toUpperCase()}${part.slice(1)} ${formatRate(components[part] ?? null, code, symbol)}`,
    )
    .join(' · ');
}

export function storedLocalPerUsd(
  specs: Record<string, unknown> | null | undefined,
  code: string,
): number | null {
  const currency = specs?.rateCurrency ?? specs?.rate_currency;
  if (currency !== code) return null;
  const raw = specs?.rateFx ?? specs?.rate_fx;
  const rate =
    typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function shownAmount(
  usd: number | null | undefined,
  perUsd: number,
  decimals: number,
): string {
  if (usd == null || !Number.isFinite(usd)) return '';
  if (perUsd === 1) return String(usd);
  const scale = 10 ** decimals;
  return String(Math.round(usd * perUsd * scale) / scale);
}

export function usdFromAmount(text: string, perUsd: number): number | undefined {
  const typed = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(typed) && Number.isFinite(perUsd) && perUsd > 0
    ? typed / perUsd
    : undefined;
}

export function processGroupToOpenOn(scope: readonly string[]): string {
  return scope.length === 0 || scope.includes('Machining')
    ? 'Machining'
    : (scope[0] ?? 'Machining');
}

export function regionToShow(
  regions: readonly CostRegion[],
  asked: string,
): CostRegion | null {
  return (
    regions.find((r) => r.region === asked) ??
    regions.find((r) => r.isDefault) ??
    regions[0] ??
    null
  );
}

export function dayLabel(date: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!m) return null;
  const [, year = '', monthNumber, day] = m;
  const month = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ][Number(monthNumber) - 1];
  return month ? `${String(Number(day))} ${month} ${year}` : null;
}
