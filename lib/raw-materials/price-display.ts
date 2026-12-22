export type CostRegion =
  'india' | 'usa' | 'china' | 'mexico' | 'france' | 'germany' | 'w_europe' | 'e_europe';

export const COST_REGION_LABELS: Record<CostRegion, string> = {
  india: 'India',
  usa: 'USA',
  china: 'China',
  mexico: 'Mexico',
  france: 'France',
  germany: 'Germany',
  w_europe: 'W. Europe',
  e_europe: 'E. Europe',
};

export type StockLocation = 'USA' | 'India';

export function stockLocationOf(region: CostRegion): StockLocation | null {
  return region === 'india' ? 'India' : region === 'usa' ? 'USA' : null;
}

const usd = (value: number, digits: number) => `$${value.toFixed(digits)}`;
const inr = (value: number) =>
  `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface ShownPrice {
  primary: string;
  secondary: string | null;
}

export function shownPrice(
  usdPerKg: number | null | undefined,
  region: CostRegion,
  inrPerUsd: number | null | undefined,
  usdDigits = 2,
): ShownPrice | null {
  if (usdPerKg == null || !(usdPerKg > 0)) return null;
  if (region === 'india' && inrPerUsd != null && inrPerUsd > 0)
    return { primary: inr(usdPerKg * inrPerUsd), secondary: usd(usdPerKg, usdDigits) };
  return { primary: usd(usdPerKg, usdDigits), secondary: null };
}

const MONTHS = [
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
];

export function monthOf(date: string | null | undefined): string | null {
  const [, year, monthNumber] = /^(\d{4})-(\d{2})-\d{2}/.exec(date ?? '') ?? [];
  const month = MONTHS[Number(monthNumber) - 1];
  return year && month ? `${month} ${year}` : null;
}

export function dayOf(date: string | null | undefined): string | null {
  const [, year, monthNumber, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '') ?? [];
  const month = MONTHS[Number(monthNumber) - 1];
  return year && month && day ? `${Number(day)} ${month} ${year}` : null;
}

const KIND_LABELS: Record<string, string> = {
  market_benchmark: 'Market benchmark',
  estimated_regional: 'Estimated regional price',
  supplier_quote: 'Supplier quotation',
  customer_approved: 'Customer-approved price',
};

const CONFIDENCE_LABELS: Record<string, string> = {
  listed: 'from a dated Indian price',
  derived: 'worked out from related prices',
  estimate: 'no price found, judged against similar materials',
};

export interface PriceProvenance {
  line: string;
  detail: string;
  stale: string | null;
}

export function indiaPriceProvenance(material: {
  costIndiaKind?: string | null;
  costIndiaConfidence?: string | null;
  costIndiaAsOf?: string | null;
  costIndiaSource?: string | null;
  costIndiaStaleSince?: string | null;
}): PriceProvenance | null {
  const kind = material.costIndiaKind ? KIND_LABELS[material.costIndiaKind] : undefined;
  if (!kind) return null;
  const asOf = monthOf(material.costIndiaAsOf);
  const confidence = material.costIndiaConfidence
    ? CONFIDENCE_LABELS[material.costIndiaConfidence]
    : undefined;
  const stale = dayOf(material.costIndiaStaleSince);
  return {
    line: asOf ? `${kind} · ${asOf}` : kind,
    detail: [
      kind + (confidence ? ` (${confidence})` : ''),
      material.costIndiaSource ?? null,
    ]
      .filter(Boolean)
      .join('. '),
    stale: stale ? `Stale since ${stale}` : null,
  };
}
