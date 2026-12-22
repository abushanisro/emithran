import { NotFoundException } from '@nestjs/common';

import { ChildPartCostService } from '../../modules/child-parts/services/child-part-cost.service';

jest.mock('../../common/database/database.service', () => ({
  DatabaseService: class {},
}));

describe('ChildPartCostService.create: the BOM item must be one the caller can read', () => {
  it('refuses a BOM item that row-level security hides, and writes nothing', async () => {
    const upsert = jest.fn();
    const query: any = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      upsert,
    };
    const db = { getClient: () => ({ from: () => query }) };
    const svc = new ChildPartCostService(
      db as never,
      { log: jest.fn(), error: jest.fn() } as never,
    );
    await expect(
      svc.create({ bomItemId: 'other-org-item', makeBuy: 'buy' } as never, 'u', 't'),
    ).rejects.toThrow(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });
});
