import { BOMItemsService } from '../../../modules/bom-items/bom-items.service';
import {
  BOMItemType,
  CreateBOMItemDto,
} from '../../../modules/bom-items/dto/bom-items.dto';

import type { DatabaseService } from '../../../common/database/database.service';

const METALS = [
  {
    id: 'm1',
    name: 'Aluminum, ANSI 6061',
    grade: 'Generic Aluminum, ANSI 6061',
    material_group: 'Ferrous & Non-Ferrous',
    material_type: 'Aluminum',
    density_kg_m3: 2700,
  },
  {
    id: 'm2',
    name: 'Generic ISO JMB 500-5',
    grade: 'Generic ISO JMB 500-5',
    material_group: 'Ferrous & Non-Ferrous',
    material_type: 'Malleable Cast Iron',
    density_kg_m3: 7100,
  },
];

function setUp(
  metals: { data: unknown[] | null; error: { message: string } | null } = {
    data: METALS,
    error: null,
  },
) {
  const inserted: Record<string, unknown>[] = [];
  const scopes: string[] = [];
  const from = jest.fn((table: string) => {
    if (table === 'raw_materials')
      return {
        select: () => ({
          eq: () => ({
            or: (filter: string) => {
              scopes.push(filter);
              return Promise.resolve(metals);
            },
            is: (column: string) => {
              scopes.push(`${column} is null`);
              return Promise.resolve(metals);
            },
          }),
        }),
      };
    const chain: Record<string, unknown> = {};
    chain.insert = (row: Record<string, unknown>) => {
      inserted.push(row);
      return chain;
    };
    chain.select = () => chain;
    chain.limit = () =>
      Promise.resolve({
        data: [{ id: 'new', annual_volume: 1, ...inserted.at(-1) }],
        error: null,
      });
    return chain;
  });
  const database = {
    getPrivilegedClient: () => ({ from }),
  } as unknown as DatabaseService;
  return { service: new BOMItemsService(database, {} as never), inserted, from, scopes };
}
const part = (name: string, over: Partial<CreateBOMItemDto> = {}): CreateBOMItemDto =>
  Object.assign(
    new CreateBOMItemDto(),
    {
      bomId: 'b',
      name,
      partNumber: name,
      itemType: BOMItemType.CHILD_PART,
      quantity: 1,
      unitCost: 0,
      unit: 'pcs',
    },
    over,
  );

describe('an imported part gets the material its name states', () => {
  it('is made with the one database material its name names, marked as read from the CAD file', async () => {
    const { service, inserted } = setUp();
    await service.createForUpload(part('100-100000-001-a01_K_ AL ALY_6061-T6'), 'u', 'o');
    expect(inserted[0]).toMatchObject({
      material_grade: 'Aluminum, ANSI 6061',
      material_source: 'cad',
    });
  });

  it("reads only the shared catalog and the uploader's own organization's materials", async () => {
    const { service, scopes } = setUp();
    await service.createForUpload(
      part('100-100000-001-a01_K_ AL ALY_6061-T6'),
      'u',
      'org-1',
    );
    await service.createForUpload(
      part('100-100000-001-a01_K_ AL ALY_6061-T6'),
      'u',
      null,
    );
    expect(scopes).toEqual([
      'organization_id.is.null,organization_id.eq."org-1"',
      'organization_id is null',
    ]);
  });

  it('leaves a part without a material when its name states none, or it has one already, or it is not a part', async () => {
    const { service, inserted, from } = setUp();
    await service.createForUpload(
      part('9000-4EN500_B_ INSERT_THREADED_1_4-20 X .500 LG'),
      'u',
      'o',
    );
    await service.createForUpload(
      part('BRACKET AL 6061', { materialGrade: 'Stainless Steel, AISI 316L' }),
      'u',
      'o',
    );
    await service.createForUpload(
      part('HSNG AL 6061', { itemType: BOMItemType.ASSEMBLY }),
      'u',
      'o',
    );
    expect(inserted.map((row) => row.material_grade)).toEqual([
      undefined,
      'Stainless Steel, AISI 316L',
      undefined,
    ]);
    expect(from).not.toHaveBeenCalledWith('raw_materials');
  });

  it('never fails the import when the materials cannot be read', async () => {
    const { service, inserted } = setUp({ data: null, error: { message: 'down' } });
    await service.createForUpload(part('100-100000-001-a01_K_ AL ALY_6061-T6'), 'u', 'o');
    expect(inserted[0]?.material_grade).toBeUndefined();
  });
});
