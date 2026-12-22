import { ToolingCostService } from '../../../modules/tooling-costs/services/tooling-cost.service';

function build() {
  const inserted: Record<string, unknown>[] = [];
  const client = {
    from: (table: string) => ({
      insert: (record: Record<string, unknown>) => {
        inserted.push({ table, ...record });
        return {
          select: () => ({
            single: () => Promise.resolve({ data: { id: 'r1', ...record }, error: null }),
          }),
        };
      },
    }),
  };
  const service = new ToolingCostService(
    { getClient: () => client } as never,
    { catalog: jest.fn() } as never,
  );
  return { service, inserted };
}
const mold = {
  bomItemId: 'i1',
  toolingType: 'mold',
  description: 'Injection mold (SPI Class104)',
  unitCost: 9808.59,
  quantity: 1,
  amortizationParts: 5000,
  usagePercentage: 100,
  isCustom: true,
  isActive: true,
};

describe("a tooling record's currency", () => {
  it('is declared when the caller knows it: a tool the cost engines priced can be added into the part total', async () => {
    const { service, inserted } = build();
    const made = await service.create(mold as never, 'u', 't', 'o', { currency: 'USD' });
    expect(inserted[0]).toMatchObject({
      table: 'tooling_cost_records',
      currency: 'USD',
      cost_currency_basis: 'local',
      cost_currency_local: 'USD',
      cost_fx_rate_from_local: null,
    });
    expect(made.costCurrencyBasis).toBe('local');
    expect(inserted[0]).toMatchObject({
      unit_cost: 9808.59,
      total_tooling_investment: 9808.59,
      amortization_parts: 5000,
    });
    expect(inserted[0]?.total_cost).toBeCloseTo(1.9617, 4);
  });

  it('stays unverified for a tool typed in with no currency, and for a currency that is not one', async () => {
    const byHand = build();
    const made = await byHand.service.create(mold as never, 'u', 't', 'o');
    expect(byHand.inserted[0]).toMatchObject({
      currency: 'USD',
      cost_currency_basis: 'legacy_unverified',
      cost_currency_local: null,
      cost_fx_rate_from_local: null,
    });
    expect(made.costCurrencyBasis).toBe('legacy_unverified');
    const wrong = build();
    await wrong.service.create(mold as never, 'u', 't', 'o', { currency: 'dollars' });
    expect(wrong.inserted[0]).toMatchObject({ cost_currency_basis: 'legacy_unverified' });
  });
});
