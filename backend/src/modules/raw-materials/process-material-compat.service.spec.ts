import { compatVerdict, resolveStatedMaterial } from './process-material-compat';
import { ProcessMaterialCompatService } from './process-material-compat.service';

import type { DatabaseService } from '../../common/database/database.service';
import type { Logger } from '../../common/logger/logger.service';

interface Answer {
  data: unknown;
  error: { message: string } | null;
}

function database(tables: Record<string, () => Answer>) {
  const reads: Record<string, number> = {};
  const client = {
    from(table: string) {
      const answer = (): Promise<Answer> => {
        reads[table] = (reads[table] ?? 0) + 1;
        return Promise.resolve((tables[table] ?? (() => ({ data: [], error: null })))());
      };
      const query: Record<string, unknown> = {
        select: () => query,
        or: () => query,
        order: () => query,
        range: () => answer(),
        then: (resolve: (a: Answer) => unknown) => answer().then(resolve),
      };
      return query;
    },
  };
  const tokens: string[] = [];
  const service = {
    getUserClient: (token: string) => {
      tokens.push(token);
      return client;
    },
  } as unknown as DatabaseService;
  return { service, reads, tokens };
}
function logger() {
  const warn = jest.fn();
  return { log: { warn } as unknown as Logger, warn };
}

const MATERIALS = [
  {
    material_type: 'Polycarbonate',
    material_class: 'Plastic & Rubber',
    material_group: 'Plastic & Rubber',
  },
  {
    material_type: 'Aluminum',
    material_class: 'Non-Ferrous',
    material_group: 'Die Casting',
  },
];
const LINKS = [
  { process_group: 'Plastic Molding', material_group: 'Plastic & Rubber' },
  { process_group: 'Die Casting', material_group: 'Die Casting' },
];
const answering = () => ({
  raw_materials: () => ({ data: MATERIALS, error: null }),
  process_material_groups: () => ({ data: LINKS, error: null }),
});
const acme = { organizationId: 'org-acme', accessToken: 'acme-token' },
  other = { organizationId: 'org-other', accessToken: 'other-token' };

describe('ProcessMaterialCompatService', () => {
  it('reads the materials and the links as the person, and makes the rules of them', async () => {
    const db = database(answering());
    const rules = await new ProcessMaterialCompatService(db.service, logger().log).rules(
      acme,
      1_000,
    );
    expect(db.tokens).toEqual(['acme-token']);
    const stated = resolveStatedMaterial('POLY CARBONATE (PC 2805)', rules);
    expect(stated).toMatchObject({
      type: 'Polycarbonate',
      materialClass: 'Plastic & Rubber',
    });
    expect(compatVerdict(rules, 'Die Casting', stated?.materialClass)).toBe('not_made');
    expect(compatVerdict(rules, 'Plastic Molding', stated?.materialClass)).toBe('made');
  });

  it('keeps one reading for five minutes, for each organization by itself', async () => {
    const db = database(answering());
    const service = new ProcessMaterialCompatService(db.service, logger().log);
    const first = await service.rules(acme, 1_000);
    expect(await service.rules(acme, 1_000 + 4 * 60_000)).toBe(first);
    expect(db.reads.raw_materials).toBe(1);
    await service.rules(other, 2_000);
    expect(db.reads.raw_materials).toBe(2);
    expect(db.tokens.at(-1)).toBe('other-token');
    await service.rules(acme, 1_000 + 6 * 60_000);
    expect(db.reads.raw_materials).toBe(3);
  });

  it('knows nothing, rules nothing out and says so in the log when Master Data cannot be read; and asks again next time', async () => {
    let down = true;
    const db = database({
      ...answering(),
      process_material_groups: () =>
        down
          ? { data: null, error: { message: 'connection refused' } }
          : { data: LINKS, error: null },
    });
    const { log, warn } = logger();
    const service = new ProcessMaterialCompatService(db.service, log);
    const rules = await service.rules(acme, 1_000);
    expect(rules.kinds.size).toBe(0);
    expect(compatVerdict(rules, 'Die Casting', 'Plastic & Rubber')).toBe('unknown');
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/no process is ruled out by material: connection refused/),
      'ProcessMaterialCompatService',
    );
    down = false;
    expect(
      compatVerdict(await service.rules(acme, 2_000), 'Die Casting', 'Plastic & Rubber'),
    ).toBe('not_made');
  });
});
