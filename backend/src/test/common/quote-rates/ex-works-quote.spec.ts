import {
  exWorksQuote,
  quoteForModel,
  validQuoteRates,
  QUOTE_LINES,
  type QuoteRates,
} from '../../../common/quote-rates/ex-works-quote';

const RATES: QuoteRates = {
  materialOverheadPct: 2,
  processOverheadPct: 3,
  rejectionPct: 2,
  sgaPct: 10,
  profitPct: 10,
  packingPct: 3,
};

describe('the ex-works quote', () => {
  it('adds each rate on its own base: overheads on the material and the process, the rest on the part cost', () => {
    const quote = exWorksQuote({ material: 40, process: 60, partCost: 100 }, RATES);
    expect(
      quote.lines.map((line) => [
        line.key,
        line.base,
        line.pct,
        line.baseAmount,
        line.amount,
      ]),
    ).toEqual([
      ['materialOverhead', 'material', 2, 40, 0.8],
      ['processOverhead', 'process', 3, 60, 1.8],
      ['rejection', 'partCost', 2, 100, 2],
      ['sga', 'partCost', 10, 100, 10],
      ['profit', 'partCost', 10, 100, 10],
      ['packing', 'partCost', 3, 100, 3],
    ]);
    expect(quote.partCost).toBe(100);
    expect(quote.additions).toBeCloseTo(27.6, 9);
    expect(quote.total).toBeCloseTo(127.6, 9);
  });

  it('compounds nothing: profit is on the part cost, not on the part cost with its overheads and SG&A', () => {
    const quote = exWorksQuote({ material: 40, process: 60, partCost: 100 }, RATES);
    expect(quote.lines.find((line) => line.key === 'profit')?.amount).toBe(10);
    expect(quote.total).toBeCloseTo(100 + 0.8 + 1.8 + 2 + 10 + 10 + 3, 9);
  });

  it('takes the part cost as given: tooling, packaging records and procured parts are in it, and in no overhead base', () => {
    const quote = exWorksQuote({ material: 40, process: 50, partCost: 100 }, RATES);
    expect(quote.additions).toBeCloseTo(0.8 + 1.5 + 25, 9);
    expect(quote.total).toBeCloseTo(127.3, 9);
  });

  it('with every rate at zero the quote is the part cost', () => {
    const none: QuoteRates = {
      materialOverheadPct: 0,
      processOverheadPct: 0,
      rejectionPct: 0,
      sgaPct: 0,
      profitPct: 0,
      packingPct: 0,
    };
    expect(
      exWorksQuote({ material: 40, process: 60, partCost: 100 }, none),
    ).toMatchObject({ additions: 0, total: 100 });
  });

  it('lists the additions in the order a quote reads them, one per rate', () => {
    expect(QUOTE_LINES.map((line) => line.label)).toEqual([
      'Material overhead',
      'Process overhead',
      'Rejection',
      'SG&A',
      'Profit',
      'Packing',
    ]);
    expect(new Set(QUOTE_LINES.map((line) => line.rate)).size).toBe(6);
  });

  it('accepts only percentages from 0 to 100', () => {
    expect(validQuoteRates(RATES)).toBe(true);
    for (const bad of [
      { profitPct: -1 },
      { profitPct: 100.5 },
      { sgaPct: Number.NaN },
      { packingPct: Infinity },
      { rejectionPct: '2' as unknown as number },
    ]) {
      expect(validQuoteRates({ ...RATES, ...bad })).toBe(false);
    }
  });

  it('states a quote to a model with every figure named: the factory, whose rates they are, each addition with its rate and what it is a percentage of', () => {
    const said = quoteForModel(
      {
        ...exWorksQuote({ material: 40, process: 60, partCost: 100 }, RATES),
        location: 'India',
        source: 'organization',
      },
      (amount) => `$${amount.toFixed(2)}`,
    );
    expect(said).toMatchObject({
      factory: 'India',
      ratesAre: "the organization's own rates for this factory",
      partCost: '$100.00',
      exWorksQuote: '$127.60',
    });
    expect(said.additions[0]).toEqual({
      name: 'Material overhead',
      ratePct: 2,
      of: 'material cost',
      ofAmount: '$40.00',
      amount: '$0.80',
    });
    expect(said.additions[4]).toEqual({
      name: 'Profit',
      ratePct: 10,
      of: 'part cost',
      ofAmount: '$100.00',
      amount: '$10.00',
    });
  });
});
