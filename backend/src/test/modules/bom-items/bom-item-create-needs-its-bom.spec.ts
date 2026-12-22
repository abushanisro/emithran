import { NotFoundException } from '@nestjs/common';

import { BOMItemsService } from '../../../modules/bom-items/bom-items.service';

describe('BOMItemsService.create needs the BOM, read as the caller', () => {
  const service = (visibleBoms: string[]) => {
    const insert = jest.fn().mockReturnValue({
      select: () => ({
        limit: () =>
          Promise.resolve({
            data: [
              {
                id: 'item',
                bom_id: 'bom',
                name: 'Part',
                item_type: 'child_part',
                quantity: 1,
                annual_volume: 1,
                created_at: '2026-01-01T00:00:00Z',
                updated_at: '2026-01-01T00:00:00Z',
              },
            ],
            error: null,
          }),
      }),
    });
    const from = jest.fn().mockImplementation((table: string) => {
      if (table !== 'boms') return { insert };
      let id = '';
      const chain: any = {};
      chain.select = jest.fn().mockReturnValue(chain);
      chain.eq = jest.fn().mockImplementation((_column: string, value: string) => {
        id = value;
        return chain;
      });
      chain.maybeSingle = jest.fn().mockImplementation(() =>
        Promise.resolve({
          data: visibleBoms.includes(id) ? { id } : null,
          error: null,
        }),
      );
      return chain;
    });
    const getUserClient = jest.fn().mockReturnValue({ from });
    return {
      made: new BOMItemsService({ getUserClient } as never, {} as never),
      insert,
      getUserClient,
      from,
    };
  };
  const dto = { bomId: 'bom', name: 'Part', partNumber: 'P-1' } as never;

  it('answers "not found" for a BOM that is gone or hidden, and inserts nothing', async () => {
    const { made, insert } = service([]);
    await expect(made.create(dto, 'user', 'token', 'org')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(insert).not.toHaveBeenCalled();
  });

  it("reads the BOM with the caller's own client, so row-level security decides what they see", async () => {
    const { made, getUserClient, from } = service([]);
    await made.create(dto, 'user', 'token', 'org').catch(() => undefined);
    expect(getUserClient).toHaveBeenCalledWith('token');
    expect(from).toHaveBeenCalledWith('boms');
  });

  it('creates the item in a BOM the caller sees', async () => {
    const { made, insert } = service(['bom']);
    await expect(made.create(dto, 'user', 'token', 'org')).resolves.toMatchObject({
      id: 'item',
    });
    expect(insert).toHaveBeenCalledTimes(1);
  });
});
