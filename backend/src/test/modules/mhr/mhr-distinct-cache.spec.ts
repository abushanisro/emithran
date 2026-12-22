import { InternalServerErrorException } from '@nestjs/common';

import { type DatabaseService } from '../../../common/database/database.service';
import { type ExchangeRateService } from '../../../common/exchange-rate/exchange-rate.service';
import { type Logger } from '../../../common/logger/logger.service';
import { type LHRService } from '../../../modules/lhr/lhr.service';
import { MHRService } from '../../../modules/mhr/mhr.service';

const token = (sub: string) =>
  `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;

interface RpcAnswer {
  data: unknown;
  error: { message: string } | null;
}

function setup(answers: Record<string, RpcAnswer>) {
  const calls: { fn: string; args: unknown }[] = [];
  const rpc = jest.fn((fn: string, args?: unknown) => {
    calls.push({ fn, args });
    return Promise.resolve(answers[fn] ?? { data: [], error: null });
  });
  const deleteChain: Record<string, jest.Mock> = {};
  deleteChain.delete = jest.fn(() => deleteChain);
  deleteChain.eq = jest.fn(() => deleteChain);
  deleteChain.select = jest.fn(() =>
    Promise.resolve({ data: [{ id: 'x' }], error: null }),
  );
  const db = {
    getClient: jest.fn(() => ({ rpc })),
    getUserClient: jest.fn(() => ({ from: jest.fn(() => deleteChain) })),
  } as unknown as DatabaseService;
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;
  return {
    service: new MHRService(db, logger, {} as ExchangeRateService, {} as LHRService),
    calls,
  };
}

const values = (data: (string | null)[]): RpcAnswer => ({ data, error: null });

describe('MHR distinct lists come from the database, once, and are cached', () => {
  it('asks the database for the named column and returns a clean, sorted list', async () => {
    const { service, calls } = setup({
      mhr_distinct_values: values(['USA', 'India', null, '', 'USA']),
    });
    expect(await service.getDistinctLocations(token('u1'))).toEqual(['India', 'USA']);
    expect(calls).toEqual([
      { fn: 'mhr_distinct_values', args: { p_column: 'location' } },
    ]);
  });

  it('each list asks for its own column', async () => {
    const { service, calls } = setup({ mhr_distinct_values: values(['x']) });
    await service.getDistinctLocations(token('u1'));
    await service.getDistinctProcessGroups(token('u1'));
    await service.getDistinctManufacturerCountries(token('u1'));
    await service.getDistinctWageGrades(token('u1'));
    expect(calls.map((c) => (c.args as { p_column: string }).p_column)).toEqual([
      'location',
      'process_group',
      'manufacturer_country',
      'wage_grade',
    ]);
  });

  it('the second request for the same user does not touch the database', async () => {
    const { service, calls } = setup({ mhr_distinct_values: values(['USA']) });
    await service.getDistinctLocations(token('u1'));
    await service.getDistinctLocations(token('u1'));
    expect(calls).toHaveLength(1);
  });

  it('a different user reads for themselves (row-level security decides each list)', async () => {
    const { service, calls } = setup({ mhr_distinct_values: values(['USA']) });
    await service.getDistinctLocations(token('u1'));
    await service.getDistinctLocations(token('u2'));
    expect(calls).toHaveLength(2);
  });

  it('a write empties the cache, so the next request reads fresh data', async () => {
    const { service, calls } = setup({ mhr_distinct_values: values(['USA']) });
    await service.getDistinctLocations(token('u1'));
    await service.removeAll('u1', token('u1'));
    await service.getDistinctLocations(token('u1'));
    expect(calls).toHaveLength(2);
  });

  it('categories are derived from the distinct sources, first appearance deciding the machine class', async () => {
    const { service, calls } = setup({
      mhr_distinct_category_sources: {
        data: [
          {
            benchmark_source_key: 'Inspection:cmm',
            machine_class: null,
            process_group: 'Machining',
            commodity_code: null,
          },
          {
            benchmark_source_key: 'Inspection:cmm',
            machine_class: 'cmm',
            process_group: 'Machining',
            commodity_code: null,
          },
          {
            benchmark_source_key: null,
            machine_class: 'press',
            process_group: null,
            commodity_code: 'PM',
          },
        ],
        error: null,
      },
    });
    const out = await service.getDistinctCategoriesWithClass(token('u1'));
    expect(calls).toEqual([{ fn: 'mhr_distinct_category_sources', args: undefined }]);
    expect(out.find((c) => c.category === 'Inspection')).toEqual({
      category: 'Inspection',
      machineClass: 'cmm',
    });
    expect(out.map((c) => c.category)).toEqual(
      [...out.map((c) => c.category)].sort((a, b) => a.localeCompare(b)),
    );
  });

  it('keeps the old failure behaviour: a failed list is empty, except process groups which refuse to answer empty', async () => {
    const failure: RpcAnswer = { data: null, error: { message: 'db down' } };
    const { service } = setup({ mhr_distinct_values: failure });
    expect(await service.getDistinctLocations(token('u1'))).toEqual([]);
    await expect(service.getDistinctProcessGroups(token('u1'))).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});

describe('a failed read is never remembered', () => {
  it.each([
    ['locations', 'getDistinctLocations' as const],
    ['manufacturer countries', 'getDistinctManufacturerCountries' as const],
    ['wage grades', 'getDistinctWageGrades' as const],
  ])(
    '%s: empty while the database cannot answer, data as soon as it can',
    async (_label, method) => {
      let healthy = false;
      const rpc = jest.fn(() =>
        Promise.resolve(
          healthy
            ? { data: ['A', 'B'], error: null }
            : {
                data: null,
                error: { message: 'function not found in the schema cache' },
              },
        ),
      );
      const db = { getClient: jest.fn(() => ({ rpc })) } as unknown as DatabaseService;
      const logger = {
        log: jest.fn(),
        error: jest.fn(),
        warn: jest.fn(),
      } as unknown as Logger;
      const service = new MHRService(
        db,
        logger,
        {} as ExchangeRateService,
        {} as LHRService,
      );

      expect(await service[method](token('u1'))).toEqual([]);
      healthy = true;
      expect(await service[method](token('u1'))).toEqual(['A', 'B']);
      expect(await service[method](token('u1'))).toEqual(['A', 'B']);
      expect(rpc).toHaveBeenCalledTimes(2);
    },
  );

  it('categories too', async () => {
    let healthy = false;
    const rpc = jest.fn(() =>
      Promise.resolve(
        healthy
          ? {
              data: [
                {
                  benchmark_source_key: 'Inspection',
                  machine_class: 'cmm',
                  process_group: 'Machining',
                },
              ],
              error: null,
            }
          : { data: null, error: { message: 'down' } },
      ),
    );
    const db = { getClient: jest.fn(() => ({ rpc })) } as unknown as DatabaseService;
    const logger = {
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
    } as unknown as Logger;
    const service = new MHRService(
      db,
      logger,
      {} as ExchangeRateService,
      {} as LHRService,
    );
    expect(await service.getDistinctCategoriesWithClass(token('u1'))).toEqual([]);
    healthy = true;
    expect(await service.getDistinctCategoriesWithClass(token('u1'))).toEqual([
      { category: 'Inspection', machineClass: 'cmm' },
    ]);
  });
});

describe('categories over the reduced sources equal categories over every row', () => {
  interface Raw {
    benchmark_source_key: string | null;
    machine_class: string | null;
    process_group: string | null;
    commodity_code: string | null;
  }
  interface Reduced {
    benchmark_source_key: string | null;
    machine_class: string | null;
    process_group: string | null;
  }
  const pick = <T>(seed: () => number, xs: T[]): T => xs[Math.floor(seed() * xs.length)];
  const lcg = (n: number) => () =>
    (n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296;

  /* eslint-disable @typescript-eslint/prefer-nullish-coalescing */
  const reduce = (r: Raw): Reduced => ({
    benchmark_source_key:
      r.benchmark_source_key === null
        ? null
        : r.benchmark_source_key.split(':')[0].trim() || null,
    machine_class: r.machine_class,
    process_group: r.process_group || r.commodity_code || null,
  });
  /* eslint-enable @typescript-eslint/prefer-nullish-coalescing */
  const firstSeenDistinct = (rows: Reduced[]): Reduced[] => {
    const seen = new Set<string>();
    return rows.filter((r) => {
      const k = JSON.stringify(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('seed %i', async (seedNo) => {
    const rnd = lcg(seedNo * 7919);
    const keys = [
      null,
      '',
      ':x',
      '  Inspection  :CMM',
      'Inspection:Bench',
      'Press:Hydraulic',
      'Casting:Pit',
      ' Deburr : Brush',
    ];
    const classes = [null, '', 'cmm', 'press', 'gun_drill', 'fiber_laser', 'sand_mixer'];
    const groups = [null, '', 'Machining', 'Sheet Metal', 'Plastic Molding'];
    const commodity = [null, '', 'PM', 'SM'];
    const rows: Raw[] = Array.from({ length: 500 }, () => ({
      benchmark_source_key: pick(rnd, keys),
      machine_class: pick(rnd, classes),
      process_group: pick(rnd, groups),
      commodity_code: pick(rnd, commodity),
    }));
    const reduced = firstSeenDistinct(rows.map(reduce));
    for (const scope of [undefined, 'Machining', 'Plastic Molding', 'PM']) {
      const fromAll = setup({
        mhr_distinct_category_sources: { data: rows, error: null },
      }).service;
      const fromReduced = setup({
        mhr_distinct_category_sources: { data: reduced, error: null },
      }).service;
      expect(await fromReduced.getDistinctCategoriesWithClass(token('u'), scope)).toEqual(
        await fromAll.getDistinctCategoriesWithClass(token('u'), scope),
      );
    }
  });
});
