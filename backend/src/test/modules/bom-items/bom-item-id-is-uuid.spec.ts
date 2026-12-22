import { ParseUUIDPipe } from '@nestjs/common';
import { PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';

import { BOMItemsController } from '../../../modules/bom-items/bom-items.controller';

interface RouteArg {
  index: number;
  data?: unknown;
  pipes?: unknown[];
}

const isUuidPipe = (pipe: unknown): boolean =>
  pipe === ParseUUIDPipe || pipe instanceof ParseUUIDPipe;

function idParams(): { method: string; path: string; checked: boolean }[] {
  const proto = BOMItemsController.prototype as unknown as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).flatMap((method) => {
    const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, BOMItemsController, method) ??
      {}) as Record<string, RouteArg>;
    const path = String(
      Reflect.getMetadata(PATH_METADATA, proto[method] as object) ?? '',
    );
    return Object.entries(args)
      .filter(
        ([key, arg]) => key.startsWith(`${RouteParamtypes.PARAM}:`) && arg.data === 'id',
      )
      .map(([, arg]) => ({ method, path, checked: (arg.pipes ?? []).some(isUuidPipe) }));
  });
}

describe('BOM item routes', () => {
  it('find the routes that take an id', () => {
    expect(idParams().length).toBeGreaterThanOrEqual(9);
  });

  it('check every BOM item id is a UUID before it reaches the database', () => {
    const unchecked = idParams()
      .filter((p) => !p.checked)
      .map((p) => `${p.method} (${p.path})`);
    expect(unchecked).toEqual([]);
  });

  it('refuse a malformed id with 400', async () => {
    await expect(
      new ParseUUIDPipe().transform('not-a-uuid', { type: 'param', data: 'id' }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
