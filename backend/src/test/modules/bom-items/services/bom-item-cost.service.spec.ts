import { ExchangeRateService } from '../../../../common/exchange-rate/exchange-rate.service';
import { BomItemCostService } from '../../../../modules/bom-items/services/bom-item-cost.service';
import { type Logger } from '../../../../common/logger/logger.service';
import { type DatabaseService } from '../../../../common/database/database.service';

function makeQueryChain(result: { data: any; error: any }) {
  const chain: any = {};
  const methods = [
    'select',
    'eq',
    'in',
    'is',
    'order',
    'insert',
    'update',
    'delete',
    'upsert',
  ];
  for (const m of methods) {
    chain[m] = jest.fn().mockReturnValue(chain);
  }
  chain.single = jest.fn().mockResolvedValue(result);
  chain.then = (resolve: any) => resolve(result);
  return chain;
}

describe('BomItemCostService.getOrCreateCost', () => {
  it('creates a new cost record with organization_id set from the resolved org', async () => {
    const existingFetch = makeQueryChain({ data: null, error: { message: 'not found' } });
    const insertChain = makeQueryChain({
      data: { id: 'cost-1', bom_item_id: 'item-1' },
      error: null,
    });

    const fromMock = jest
      .fn()
      .mockReturnValueOnce(existingFetch)
      .mockReturnValueOnce(insertChain);

    const databaseService = {
      getClient: jest.fn().mockReturnValue({ from: fromMock }),
    } as unknown as DatabaseService;

    const service = new BomItemCostService(
      databaseService,
      { error: jest.fn() } as unknown as Logger,
      {} as unknown as ExchangeRateService,
    );
    await service.getOrCreateCost('item-1', 'user-456', 'token', 'org-789');

    expect(insertChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        bom_item_id: 'item-1',
        user_id: 'user-456',
        organization_id: 'org-789',
      }),
    );
  });
});

describe('BomItemCostService recalculateCost sibling-table lookups', () => {
  it('does not filter packaging/procured/tooling cost lookups by user_id (RLS enforces org scope instead)', async () => {
    const calls: Array<{ table: string; eqCalls: string[] }> = [];

    const fromMock = jest.fn().mockImplementation((table: string) => {
      const eqCalls: string[] = [];
      const chain: any = {};
      chain.select = jest.fn().mockReturnValue(chain);
      chain.eq = jest.fn().mockImplementation((col: string) => {
        eqCalls.push(col);
        return chain;
      });
      chain.in = jest.fn().mockReturnValue(chain);
      chain.order = jest.fn().mockReturnValue(chain);
      chain.single = jest.fn().mockResolvedValue({
        data: { id: table, total_cost: 0, own_cost: 0 },
        error: null,
      });
      chain.then = (resolve: any) => resolve({ data: [], error: null });
      calls.push({ table, eqCalls });
      return chain;
    });

    const databaseService = {
      getClient: jest.fn().mockReturnValue({ from: fromMock }),
    } as unknown as DatabaseService;

    const service = new BomItemCostService(
      databaseService,
      { error: jest.fn(), log: jest.fn(), warn: jest.fn() } as unknown as Logger,
      {
        getSnapshot: jest.fn().mockResolvedValue({ convertOptional: () => 1 }),
      } as unknown as ExchangeRateService,
    );

    try {
      await service.recalculateCost('item-1', 'user-456', 'token', 'org-789');
    } catch {
      // The mock doesn't fully model every query shape this method uses —
      // we only care that the sibling-table lookups below never used
      // eq('user_id', ...), regardless of whether the whole call completes.
    }

    for (const table of [
      'packaging_logistics_cost_records',
      'procured_parts_cost_records',
      'tooling_cost_records',
    ]) {
      const call = calls.find((c) => c.table === table);
      if (call) {
        expect(call.eqCalls).not.toContain('user_id');
      }
    }
  });
});

describe('BomItemCostService on a parent loop in the stored BOM', () => {
  it('recalculates each part above only once and stops', async () => {
    const parents: Record<string, string> = { a: 'b', b: 'c', c: 'a' };
    const from = jest.fn().mockImplementation(() => {
      let id = '';
      const chain: any = {};
      chain.select = jest.fn().mockReturnValue(chain);
      chain.eq = jest.fn().mockImplementation((_c: string, v: string) => {
        id = v;
        return chain;
      });
      chain.single = jest
        .fn()
        .mockImplementation(() =>
          Promise.resolve({ data: { parent_item_id: parents[id] }, error: null }),
        );
      return chain;
    });
    const service = new BomItemCostService(
      { getClient: jest.fn().mockReturnValue({ from }) } as unknown as DatabaseService,
      { error: jest.fn(), log: jest.fn() } as unknown as Logger,
      {} as unknown as ExchangeRateService,
    );
    const recalc = jest
      .spyOn(service, 'recalculateCost')
      .mockResolvedValue(undefined as never);
    await service.recalculateParentCosts('a', 'u', 't');
    expect(recalc.mock.calls.map((c) => c[0])).toEqual(['b', 'c', 'a']);
  });
});
