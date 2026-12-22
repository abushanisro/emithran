import { describe, expect, it } from 'vitest';

import type { BomCost, CostAnalytics } from '@/lib/api/cost-analytics';
import { projectCosts, savingsFigure } from '@/lib/dashboard/project-costs';

const bom = (
  id: string,
  projectId: string | null,
  projectName: string | null,
  unitCost: number,
  over: Partial<BomCost> = {},
): BomCost => ({
  id,
  name: `BOM ${id}`,
  projectId,
  projectName,
  parts: 5,
  costed: 5,
  unitCost,
  annualSpend: unitCost * 1000,
  elements: {
    rawMaterial: unitCost * 0.6,
    process: unitCost * 0.4,
    tooling: 0,
    packagingLogistics: 0,
    procuredParts: 0,
  },
  askAnnual: 0,
  askShouldCostAnnual: 0,
  ...over,
});

function analytics(boms: BomCost[], over: Partial<CostAnalytics> = {}): CostAnalytics {
  const zero = { unitCost: 0, annualSpend: 0 };
  return {
    currency: 'USD',
    fxRates: {},
    coverage: {
      parts: 0,
      costed: 0,
      notCosted: 0,
      unresolved: 0,
      withAnnualVolume: 0,
      withAskPrice: 0,
      askPriceUnconverted: 0,
    },
    totals: {
      unitCost: 0,
      annualSpend: 0,
      annualHours: 0,
      grossKg: 0,
      netKg: 0,
      elements: {
        rawMaterial: zero,
        process: zero,
        tooling: zero,
        packagingLogistics: zero,
        procuredParts: zero,
      },
    },
    savings: {
      parts: 0,
      askAnnual: 0,
      shouldCostAnnual: 0,
      opportunityAnnual: 0,
      partsAboveShouldCost: 0,
      partsBelowShouldCost: 0,
      shortfallAnnual: 0,
    },
    drivers: [],
    parts: [],
    partsOmitted: 0,
    processGroups: [],
    machines: [],
    materials: [],
    boms,
    ...over,
  };
}

describe('projectCosts', () => {
  it("adds a project's BOMs into one row, the costliest project first, with no target when none is set", () => {
    const s = projectCosts(
      analytics([
        bom('a', 'p1', 'Forged parts', 5600),
        bom('b', 'p1', 'Forged parts', 80),
        bom('c', 'p2', 'Small', 10),
      ]),
      [
        { id: 'p1', name: 'Forged parts' },
        { id: 'p2', name: 'Small' },
      ],
    );
    expect(s.rows.map((r) => r.name)).toEqual(['Forged parts', 'Small']);
    expect(s.rows[0]?.unitCost).toBeCloseTo(5680);
    expect(s.rows[0]?.boms.map((b) => b.id)).toEqual(['a', 'b']);
    expect(s.rows[0]?.elements.rawMaterial).toBeCloseTo(5680 * 0.6);
    expect(s.shouldCost).toBeCloseTo(5690);
    expect(s.target).toBeNull();
    expect(s.gap).toBeNull();
    expect(s.withoutTarget).toBe(2);
  });

  it('compares a target in the analytics currency, and converts one at the rate the answer carries', () => {
    const s = projectCosts(
      analytics([bom('a', 'p1', 'Under', 80), bom('b', 'p2', 'Over', 120)], {
        fxRates: { INR: 0.012 },
      }),
      [
        { id: 'p1', name: 'Under', targetBomCost: 100, targetBomCostCurrency: 'USD' },
        { id: 'p2', name: 'Over', targetBomCost: 10_000, targetBomCostCurrency: 'INR' },
      ],
    );
    const under = s.rows.find((r) => r.id === 'p1');
    const over = s.rows.find((r) => r.id === 'p2');
    expect(under?.gap).toBeCloseTo(20);
    expect(under?.gapShare).toBeCloseTo(0.2);
    expect(over?.target).toBeCloseTo(120);
    expect(over?.gap).toBeCloseTo(0);
    expect(s.targeted).toBe(2);
    expect(s.target).toBeCloseTo(220);
    expect(s.gap).toBeCloseTo(20);
  });

  it('leaves out a target in a currency with no rate rather than guess one, and counts a project over its target', () => {
    const s = projectCosts(
      analytics([bom('a', 'p1', 'EUR target', 50), bom('b', 'p2', 'Over', 150)]),
      [
        { id: 'p1', name: 'EUR target', targetBomCost: 40, targetBomCostCurrency: 'EUR' },
        { id: 'p2', name: 'Over', targetBomCost: 100, targetBomCostCurrency: 'USD' },
      ],
    );
    expect(s.rows.find((r) => r.id === 'p1')?.targetState).toBe('unconverted');
    expect(s.targetUnconverted).toBe(1);
    expect(s.overTarget).toBe(1);
    expect(s.gap).toBeCloseTo(-50);
  });

  it('lists a project that has a target but nothing costed, without a gap', () => {
    const s = projectCosts(analytics([]), [
      { id: 'p1', name: 'Planned', targetBomCost: 500 },
    ]);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]?.target).toBe(500);
    expect(s.rows[0]?.gap).toBeNull();
    expect(s.targeted).toBe(0);
  });

  it('reads savings as the gap to target first, then the ask-price opportunity, else none with the should-cost', () => {
    const boms = [bom('a', 'p1', 'P', 80)];
    const withTarget = analytics(boms);
    expect(
      savingsFigure(
        withTarget,
        projectCosts(withTarget, [{ id: 'p1', name: 'P', targetBomCost: 100 }]),
      ),
    ).toMatchObject({ kind: 'target', amount: 20, projects: 1 });
    const savings = {
      parts: 3,
      askAnnual: 900,
      shouldCostAnnual: 600,
      opportunityAnnual: 300,
      partsAboveShouldCost: 2,
      partsBelowShouldCost: 1,
      shortfallAnnual: 0,
    };
    const withAsk = analytics(boms, { savings });
    expect(
      savingsFigure(withAsk, projectCosts(withAsk, [{ id: 'p1', name: 'P' }])),
    ).toEqual({ kind: 'ask', amount: 300, parts: 2 });
    const bare = analytics(boms);
    expect(savingsFigure(bare, projectCosts(bare, [{ id: 'p1', name: 'P' }]))).toEqual({
      kind: 'none',
      shouldCost: 80,
    });
  });
});
