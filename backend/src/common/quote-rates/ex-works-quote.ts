export interface QuoteRates {
  materialOverheadPct: number;
  processOverheadPct: number;
  rejectionPct: number;
  sgaPct: number;
  profitPct: number;
  packingPct: number;
}

export interface QuoteBases {
  material: number;
  process: number;
  partCost: number;
}

export type QuoteBase = keyof QuoteBases;
export type QuoteLineKey =
  'materialOverhead' | 'processOverhead' | 'rejection' | 'sga' | 'profit' | 'packing';

export const QUOTE_LINES: readonly {
  key: QuoteLineKey;
  label: string;
  rate: keyof QuoteRates;
  base: QuoteBase;
}[] = [
  {
    key: 'materialOverhead',
    label: 'Material overhead',
    rate: 'materialOverheadPct',
    base: 'material',
  },
  {
    key: 'processOverhead',
    label: 'Process overhead',
    rate: 'processOverheadPct',
    base: 'process',
  },
  { key: 'rejection', label: 'Rejection', rate: 'rejectionPct', base: 'partCost' },
  { key: 'sga', label: 'SG&A', rate: 'sgaPct', base: 'partCost' },
  { key: 'profit', label: 'Profit', rate: 'profitPct', base: 'partCost' },
  { key: 'packing', label: 'Packing', rate: 'packingPct', base: 'partCost' },
];

export const QUOTE_BASE_LABELS: Readonly<Record<QuoteBase, string>> = {
  material: 'material cost',
  process: 'process cost',
  partCost: 'part cost',
};

export interface QuoteLine {
  key: QuoteLineKey;
  label: string;
  pct: number;
  base: QuoteBase;
  baseAmount: number;
  amount: number;
}

export interface ExWorksQuote {
  partCost: number;
  lines: QuoteLine[];
  additions: number;
  total: number;
}

export function exWorksQuote(bases: QuoteBases, rates: QuoteRates): ExWorksQuote {
  const lines = QUOTE_LINES.map(({ key, label, rate, base }): QuoteLine => ({
    key,
    label,
    pct: rates[rate],
    base,
    baseAmount: bases[base],
    amount: (bases[base] * rates[rate]) / 100,
  }));
  const additions = lines.reduce((sum, line) => sum + line.amount, 0);
  return {
    partCost: bases.partCost,
    lines,
    additions,
    total: bases.partCost + additions,
  };
}

export function quoteForModel<M>(
  quote: ExWorksQuote & { location: string; source: 'organization' | 'default' },
  money: (amount: number) => M,
) {
  return {
    factory: quote.location,
    ratesAre:
      quote.source === 'organization'
        ? "the organization's own rates for this factory"
        : 'the default rates for this factory',
    partCost: money(quote.partCost),
    additions: quote.lines.map((line) => ({
      name: line.label,
      ratePct: line.pct,
      of: QUOTE_BASE_LABELS[line.base],
      ofAmount: money(line.baseAmount),
      amount: money(line.amount),
    })),
    exWorksQuote: money(quote.total),
    formula:
      'part cost + material overhead + process overhead + rejection + SG&A + profit + packing',
  };
}

export function validQuoteRates(rates: QuoteRates): boolean {
  return QUOTE_LINES.every(({ rate }) => {
    const pct = rates[rate];
    return typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100;
  });
}
