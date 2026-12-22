export const MATERIAL_PRICE_CURRENCY = 'USD';
export const MATERIAL_PRICE_SYMBOL = '$';

type LocationPriceField =
  | 'costIndia'
  | 'costUsa'
  | 'costChina'
  | 'costGermany'
  | 'costFrance'
  | 'costWEurope'
  | 'costEEurope'
  | 'costMexico';

export type MaterialPrices = { unitCost?: number; cost?: number } & Partial<
  Record<LocationPriceField, number>
>;

const LISTED_LOCATIONS: readonly { label: string; field: LocationPriceField }[] = [
  { label: 'India', field: 'costIndia' },
  { label: 'USA', field: 'costUsa' },
  { label: 'China', field: 'costChina' },
  { label: 'Germany', field: 'costGermany' },
  { label: 'France', field: 'costFrance' },
  { label: 'W. Europe', field: 'costWEurope' },
  { label: 'E. Europe', field: 'costEEurope' },
  { label: 'Mexico', field: 'costMexico' },
];

const PRICED_LOCATIONS: readonly {
  names: readonly string[];
  field: LocationPriceField;
}[] = [
  { names: ['india'], field: 'costIndia' },
  { names: ['usa', 'united states'], field: 'costUsa' },
  { names: ['germany'], field: 'costGermany' },
  { names: ['france'], field: 'costFrance' },
  { names: ['w. europe', 'western europe'], field: 'costWEurope' },
  { names: ['e. europe', 'eastern europe'], field: 'costEEurope' },
  { names: ['china'], field: 'costChina' },
];

function priceFieldOf(location: string | null | undefined): LocationPriceField | null {
  const name = (location ?? '').toLowerCase();
  return (
    PRICED_LOCATIONS.find((priced) => priced.names.some((part) => name.includes(part)))
      ?.field ?? null
  );
}

function firstPrice(...figures: (number | undefined)[]): number {
  return figures.find(Boolean) ?? 0;
}

function generalPriceUsdPerKg(material: MaterialPrices): number {
  return firstPrice(material.unitCost, material.cost);
}

export function materialUnitCostUsd(
  material: MaterialPrices | null | undefined,
  location: string | null | undefined,
): number {
  if (!material) return 0;
  const field = priceFieldOf(location);
  return firstPrice(field ? material[field] : generalPriceUsdPerKg(material));
}

export function shownUnitPrice(
  material: MaterialPrices,
  location: string | null | undefined,
): { usdPerKg: number; isLocationPrice: boolean } {
  const field = priceFieldOf(location);
  const general = generalPriceUsdPerKg(material);
  const local = field ? (material[field] ?? 0) : general;
  const isLocationPrice = !!location && local > 0;
  return { usdPerKg: isLocationPrice ? local : general, isLocationPrice };
}

export function listedLocationPrices(
  material: MaterialPrices,
): { label: string; usdPerKg: number }[] {
  return LISTED_LOCATIONS.flatMap(({ label, field }) => {
    const usdPerKg = material[field];
    return usdPerKg && usdPerKg > 0 ? [{ label, usdPerKg }] : [];
  });
}

export function priceInDisplayCurrency(
  usdPerKg: number,
  usdToDisplayRate: number,
): number {
  return usdPerKg * usdToDisplayRate;
}

export function storedPriceText(usdPerKg: number): string {
  return `${MATERIAL_PRICE_SYMBOL}${usdPerKg.toFixed(2)} ${MATERIAL_PRICE_CURRENCY} per kg`;
}
