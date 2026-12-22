import { BadRequestException } from '@nestjs/common';

import { BOMItemsService } from '../../../modules/bom-items/bom-items.service';

describe('BOMItemsService.update parent loop', () => {
  const parents: Record<string, string | null> = {
    child: 'part',
    part: null,
    other: null,
  };
  const service = () => {
    const from = jest.fn().mockImplementation(() => {
      let id = '';
      const chain: any = {};
      chain.select = jest.fn().mockReturnValue(chain);
      chain.eq = jest.fn().mockImplementation((_c: string, v: string) => {
        id = v;
        return chain;
      });
      chain.maybeSingle = jest
        .fn()
        .mockImplementation(() =>
          Promise.resolve({ data: { parent_item_id: parents[id] ?? null }, error: null }),
        );
      return chain;
    });
    return new BOMItemsService(
      { getUserClient: jest.fn().mockReturnValue({ from }) } as never,
      {} as never,
    );
  };

  it('refuses a parent that is the item itself or one of its descendants', async () => {
    await expect(
      service().update('part', { parentItemId: 'part' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service().update('part', { parentItemId: 'child' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
