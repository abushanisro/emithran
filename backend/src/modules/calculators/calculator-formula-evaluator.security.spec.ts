import { evaluateFormula, MAX_FORMULA_LENGTH } from './calculator-formula-evaluator';

describe('evaluateFormula (restricted mathjs)', () => {
  it('still evaluates ordinary formulas with scope values', () => {
    expect(evaluateFormula('sqrt(a^2 + b^2) * 2', { a: 3, b: 4 })).toBe(10);
    expect(evaluateFormula('ceil(2.1) + max(1, 5)', {})).toBe(8);
    expect(
      evaluateFormula('IF(x > 1, 10, 20)', {
        x: 2,
        IF: (c: boolean, t: number, f: number) => (c ? t : f),
      }),
    ).toBe(10);
  });

  it.each([
    'import({sqrt: 1}, {override: true})',
    'createUnit("foo")',
    'evaluate("1+1")',
    'parse("1+1")',
    'zeros(1000000000)',
    'ones(100000, 100000)',
    'range(0, 1e9)',
  ])('rejects %s', (expression) => {
    expect(() => evaluateFormula(expression, {})).toThrow();
  });

  it('does not let a formula change the maths for the next formula', () => {
    expect(() => evaluateFormula('import({sqrt: 1}, {override: true})', {})).toThrow();
    expect(evaluateFormula('sqrt(16)', {})).toBe(4);
  });

  it('refuses a formula over the length limit', () => {
    expect(() => evaluateFormula('1+'.repeat(MAX_FORMULA_LENGTH) + '1', {})).toThrow(
      /at most/,
    );
  });
});
