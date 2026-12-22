import {
  evaluateCalculatorFormulas,
  normalizeFieldName,
  type CalculatorFieldRow,
} from '../../../modules/calculators/calculator-formula-evaluator';

function field(
  field_name: string,
  field_type: 'number' | 'text' | 'calculated',
  display_order: number,
  default_value: string | null = null,
): CalculatorFieldRow {
  return {
    id: `f${String(display_order)}`,
    field_name,
    field_type,
    display_order,
    default_value,
  };
}

const INSPECTION_FIELDS: CalculatorFieldRow[] = [
  field('MHR per Hour', 'number', 1, null),
  field('LHR per Hour', 'number', 2, null),
  field('Method', 'text', 3, 'visual'),
  field('Visual Pass Base', 'number', 4, '0'),
  field('Holes to Inspect', 'number', 5, '0'),
  field('Hole Check Time', 'number', 6, '0'),
  field('Bends to Inspect', 'number', 7, '0'),
  field('Bend Check Time', 'number', 8, '0'),
  field('Threads to Inspect', 'number', 9, '0'),
  field('Thread Gauge Time', 'number', 10, '0'),
  field('Has Thickness Check', 'number', 11, '0'),
  field('Thickness Check Time', 'number', 12, '0'),
  field('Has Dimension Check', 'number', 13, '0'),
  field('Dimension Check Time', 'number', 14, '0'),
  field(
    'Total Time',
    'calculated',
    15,
    '{Visual Pass Base} + {Holes to Inspect} * {Hole Check Time} + {Bends to Inspect} * {Bend Check Time} + {Threads to Inspect} * {Thread Gauge Time} + {Has Thickness Check} * {Thickness Check Time} + {Has Dimension Check} * {Dimension Check Time}',
  ),
  field('Total Time Min', 'calculated', 16, '{Total Time} / 60'),
  field('Machine Cost', 'calculated', 17, '{MHR per Hour} * {Total Time} / 3600'),
  field('Labour Cost', 'calculated', 18, '{LHR per Hour} * {Total Time} / 3600'),
  field('Total Process Cost', 'calculated', 19, '{Machine Cost} + {Labour Cost}'),
];

const PEM_FIELDS: CalculatorFieldRow[] = [
  field('MHR per Hour', 'number', 1, null),
  field('LHR per Hour', 'number', 2, null),
  field('OLE', 'number', 3, '80'),
  field('Setup Percentage', 'number', 4, '30'),
  field('Insertion Cycle Time', 'number', 5, null),
  field('No Of Insertions', 'number', 6, '1'),
  field('Total Time', 'calculated', 7, '{No Of Insertions} * {Insertion Cycle Time}'),
  field('Machine Cost', 'calculated', 8, '{MHR per Hour} * {Total Time} / 3600'),
  field(
    'Labour Cost',
    'calculated',
    9,
    '{LHR per Hour} * {Total Time} / (3600 * ({OLE} / 100))',
  ),
  field('Process Cost', 'calculated', 10, '{Machine Cost} + {Labour Cost}'),
  field('Setup Cost', 'calculated', 11, '{Process Cost} * ({Setup Percentage} / 100)'),
  field('Total Process Cost', 'calculated', 12, '{Process Cost} + {Setup Cost}'),
];

function totalTimeSec(
  fields: CalculatorFieldRow[],
  seed: Record<string, number | string>,
): number {
  const { scope } = evaluateCalculatorFormulas(fields, [], seed);
  return scope[normalizeFieldName('Total Time')] as number;
}

describe('Sheet Metal - Inspection calculator (machine_class cmm)', () => {
  const REPORTED_PART_SEED = {
    'Visual Pass Base': 30,
    'Holes to Inspect': 4,
    'Hole Check Time': 5,
    'Bends to Inspect': 4,
    'Bend Check Time': 8,
    'Threads to Inspect': 0,
    'Thread Gauge Time': 0,
    'Has Thickness Check': 1,
    'Thickness Check Time': 6,
    'Has Dimension Check': 1,
    'Dimension Check Time': 10,
  };

  it('sums the real sampled feature counts and per-feature times', () => {
    expect(totalTimeSec(INSPECTION_FIELDS, REPORTED_PART_SEED)).toBe(98);
  });

  it('clears the >= 1 second floor that writeProcessLinesAsRecords enforces', () => {
    expect(totalTimeSec(INSPECTION_FIELDS, REPORTED_PART_SEED)).toBeGreaterThanOrEqual(1);
  });

  it('drops a feature class out of the total when this part has none of it', () => {
    const noBends = { ...REPORTED_PART_SEED, 'Bends to Inspect': 0 };
    expect(totalTimeSec(INSPECTION_FIELDS, noBends)).toBe(98 - 32);
  });

  it('still totals a real visual pass when the part has no countable features', () => {
    const baseOnly = {
      'Visual Pass Base': 30,
      'Holes to Inspect': 0,
      'Hole Check Time': 0,
      'Bends to Inspect': 0,
      'Bend Check Time': 0,
      'Threads to Inspect': 0,
      'Thread Gauge Time': 0,
      'Has Thickness Check': 0,
      'Thickness Check Time': 0,
      'Has Dimension Check': 0,
      'Dimension Check Time': 0,
    };
    expect(totalTimeSec(INSPECTION_FIELDS, baseOnly)).toBe(30);
  });

  it('reports no machine/labour cost rather than a zero one when no rate is seeded', () => {
    const { scope } = evaluateCalculatorFormulas(
      INSPECTION_FIELDS,
      [],
      REPORTED_PART_SEED,
    );
    expect(scope[normalizeFieldName('Machine Cost')]).toBeUndefined();
    expect(scope[normalizeFieldName('Labour Cost')]).toBeUndefined();
  });

  it('prices machine and labour from a seeded real rate when one is supplied', () => {
    const { scope } = evaluateCalculatorFormulas(INSPECTION_FIELDS, [], {
      ...REPORTED_PART_SEED,
      'MHR per Hour': 36,
      'LHR per Hour': 18,
    });
    expect(scope[normalizeFieldName('Machine Cost')]).toBeCloseTo((36 * 98) / 3600, 6);
    expect(scope[normalizeFieldName('Labour Cost')]).toBeCloseTo((18 * 98) / 3600, 6);
  });
});

describe('Sheet Metal - PEM Insertion calculator (machine_class pem_press)', () => {
  const PEM_GROUP_SEED = { 'Insertion Cycle Time': 4, 'No Of Insertions': 3 };

  it('multiplies the real looked-up insertion time by the real insertion count', () => {
    expect(totalTimeSec(PEM_FIELDS, PEM_GROUP_SEED)).toBe(12);
  });

  it('clears the >= 1 second persistence floor for a single insertion', () => {
    expect(
      totalTimeSec(PEM_FIELDS, { 'Insertion Cycle Time': 4, 'No Of Insertions': 1 }),
    ).toBe(4);
  });

  it('yields no total time when the hardware lookup found no insertion time', () => {
    const { scope } = evaluateCalculatorFormulas(PEM_FIELDS, [], {
      'No Of Insertions': 3,
    });
    expect(scope[normalizeFieldName('Total Time')]).toBeUndefined();
  });

  it('no longer derives a cost from the fabricated INR rate defaults', () => {
    const { scope } = evaluateCalculatorFormulas(PEM_FIELDS, [], PEM_GROUP_SEED);
    expect(scope[normalizeFieldName('Machine Cost')]).toBeUndefined();
    expect(scope[normalizeFieldName('Labour Cost')]).toBeUndefined();
    expect(scope[normalizeFieldName('Total Process Cost')]).toBeUndefined();
  });

  it('prices from a seeded real rate, applying the stored OLE and setup percentages', () => {
    const { scope } = evaluateCalculatorFormulas(PEM_FIELDS, [], {
      ...PEM_GROUP_SEED,
      'MHR per Hour': 60,
      'LHR per Hour': 24,
    });
    const machine = (60 * 12) / 3600;
    const labour = (24 * 12) / (3600 * 0.8);
    expect(scope[normalizeFieldName('Machine Cost')]).toBeCloseTo(machine, 6);
    expect(scope[normalizeFieldName('Labour Cost')]).toBeCloseTo(labour, 6);
    expect(scope[normalizeFieldName('Total Process Cost')]).toBeCloseTo(
      (machine + labour) * 1.3,
      6,
    );
  });
});
