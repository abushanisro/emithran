import { RawMaterialsService } from '../../../modules/raw-materials/raw-materials.service';
import {
  moldingCostableFilter,
  moldingFeedstockFilter,
} from '../../../modules/raw-materials/material-moldability';

function recordingClient(rows: unknown[], links: Record<string, string[]>) {
  const calls: Array<[string, unknown[]]> = [];
  const builder: any = new Proxy(
    {},
    {
      get(_t, name: string) {
        if (name === 'then')
          return (resolve: (v: unknown) => void) =>
            resolve({ data: rows, error: null, count: rows.length });
        return (...args: unknown[]) => {
          calls.push([name, args]);
          return builder;
        };
      },
    },
  );
  const linkBuilder: any = {
    select: () => linkBuilder,
    eq: async (_column: string, processGroup: string) => ({
      data: (links[processGroup] ?? []).map((material_group) => ({ material_group })),
      error: null,
    }),
  };
  const client = {
    from: (table: string) =>
      table === 'process_material_groups'
        ? linkBuilder
        : {
            select: (...a: unknown[]) => {
              calls.push(['select', a]);
              return builder;
            },
          },
  };
  return { client, calls };
}

function serviceOver(client: unknown) {
  const database = { getUserClient: () => client } as never;
  const logger = {
    log: () => undefined,
    error: () => undefined,
    warn: () => undefined,
  } as never;
  return new RawMaterialsService(database, logger);
}

describe('the material picker for a process group', () => {
  const links = {
    'Plastic Molding': ['Plastic & Rubber'],
    'Assembly Molding': ['Plastic & Rubber'],
    Machining: ['Steel'],
  };

  it('offers a molding process only molding feedstock: the printing resins in its material group are filtered out in the database', async () => {
    const { client, calls } = recordingClient([], links);
    await serviceOver(client).findAll({ processGroup: 'Plastic Molding' } as never);
    expect(calls).toContainEqual(['in', ['material_group', ['Plastic & Rubber']]]);
    expect(calls).toContainEqual(['or', [moldingFeedstockFilter()]]);
  });

  it('and only the grades the engine can cost: an older catalog row with no injection pressure and no cure time is not offered', async () => {
    const { client, calls } = recordingClient([], links);
    await serviceOver(client).findAll({ processGroup: 'Plastic Molding' } as never);
    expect(calls).toContainEqual(['or', [moldingCostableFilter()]]);
  });

  it('offers insert molding (Assembly Molding) the same costable molding feedstock: no PolyJet or SLA resin, no stock shape', async () => {
    const { client, calls } = recordingClient([], links);
    await serviceOver(client).findAll({ processGroup: 'Assembly Molding' } as never);
    expect(calls).toContainEqual(['in', ['material_group', ['Plastic & Rubber']]]);
    expect(calls).toContainEqual(['or', [moldingFeedstockFilter()]]);
    expect(calls).toContainEqual(['or', [moldingCostableFilter()]]);
  });

  it('does not filter any other process by form', async () => {
    const { client, calls } = recordingClient([], links);
    await serviceOver(client).findAll({ processGroup: 'Machining' } as never);
    expect(calls.filter(([name]) => name === 'or')).toEqual([]);
  });

  it('does not filter a list that names no process', async () => {
    const { client, calls } = recordingClient([], links);
    await serviceOver(client).findAll({} as never);
    expect(calls.filter(([name]) => name === 'or')).toEqual([]);
  });
});
