import { MaterialPriceRunner } from '../../../modules/material-prices/material-price.runner';

import type { PriceIndex } from '../../../modules/material-prices/material-price.store';
import type { PriceSource } from '../../../modules/material-prices/price-index-reader';
import type { Observation } from '../../../modules/material-prices/price-sources';

const INDICES: PriceIndex[] = [
  { code: 'WB_ALUMINIUM', source: 'world_bank_pink_sheet', series: 'Aluminum' },
  { code: 'WB_COPPER', source: 'world_bank_pink_sheet', series: 'Copper' },
  { code: 'BLS_STEEL_MILL', source: 'bls_ppi', series: 'WPU1017' },
];
const LAST = '2026-11-01';
const BEFORE = '2026-10-01';

function setup(
  options: {
    due?: boolean;
    sources?: Partial<Record<PriceSource, Map<string, Observation[]> | Error>>;
    stored?: Record<string, Observation>;
  } = {},
) {
  const saved: Record<string, Observation[]> = {};
  const failures: Record<string, string> = {};
  const store = {
    claim: jest.fn(() => Promise.resolve(options.due ?? true)),
    finish: jest.fn(() => Promise.resolve()),
    indices: jest.fn(() => Promise.resolve(INDICES)),
    lastStored: jest.fn((code: string) =>
      Promise.resolve(options.stored?.[code] ?? null),
    ),
    save: jest.fn((code: string, observations: Observation[]) => {
      saved[code] = observations;
      return Promise.resolve();
    }),
    failed: jest.fn((code: string, why: string) => {
      failures[code] = why;
      return Promise.resolve();
    }),
    apply: jest.fn(() => Promise.resolve(7)),
  };
  const sources: Partial<Record<PriceSource, Map<string, Observation[]> | Error>> =
    options.sources ?? {
      world_bank_pink_sheet: new Map([
        [
          'Aluminum',
          [
            { period: BEFORE, value: 3061 },
            { period: LAST, value: 3093 },
          ],
        ],
        ['Copper', [{ period: LAST, value: 13109 }]],
      ]),
      bls_ppi: new Map([['WPU1017', [{ period: BEFORE, value: 399.645 }]]]),
    };
  const reader = {
    read: jest.fn((source: PriceSource) => {
      const answer = sources[source];
      return !answer || answer instanceof Error
        ? Promise.reject(answer ?? new Error('no answer'))
        : Promise.resolve(answer);
    }),
  };
  const runner = new MaterialPriceRunner(store as never, reader as never);
  return { runner, store, reader, saved, failures };
}

describe('MaterialPriceRunner', () => {
  afterEach(() => {
    delete process.env.MATERIAL_PRICE_RUNNER;
  });

  it('does nothing when no refresh is due or another instance has the turn', async () => {
    const { runner, store, reader } = setup({ due: false });
    await runner.tick();
    expect(reader.read).not.toHaveBeenCalled();
    expect(store.apply).not.toHaveBeenCalled();
    expect(store.finish).not.toHaveBeenCalled();
  });

  it('reads each source once for all its indices, stores what it read, prices the catalog and closes the turn as good', async () => {
    const { runner, store, reader, saved } = setup();
    await runner.tick();
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(reader.read).toHaveBeenCalledWith('world_bank_pink_sheet', [
      'Aluminum',
      'Copper',
    ]);
    expect(reader.read).toHaveBeenCalledWith('bls_ppi', ['WPU1017']);
    expect(Object.keys(saved).sort()).toEqual([
      'BLS_STEEL_MILL',
      'WB_ALUMINIUM',
      'WB_COPPER',
    ]);
    expect(saved.WB_ALUMINIUM).toHaveLength(2);
    expect(store.apply).toHaveBeenCalledTimes(1);
    expect(store.finish).toHaveBeenCalledWith(true, '3 indices read, 7 prices changed');
  });

  it('a source that is down takes only its own indices with it: the rest is stored, the catalog is still priced, and the turn comes round sooner', async () => {
    const { runner, store, saved, failures } = setup({
      sources: {
        world_bank_pink_sheet: new Error('timeout of 60000ms exceeded'),
        bls_ppi: new Map([['WPU1017', [{ period: BEFORE, value: 399.645 }]]]),
      },
    });
    await runner.tick();
    expect(Object.keys(saved)).toEqual(['BLS_STEEL_MILL']);
    expect(failures).toEqual({
      WB_ALUMINIUM: 'timeout of 60000ms exceeded',
      WB_COPPER: 'timeout of 60000ms exceeded',
    });
    expect(store.apply).toHaveBeenCalledTimes(1);
    expect(store.finish).toHaveBeenCalledWith(
      false,
      expect.stringContaining(
        'not read: WB_ALUMINIUM (timeout of 60000ms exceeded); WB_COPPER',
      ),
    );
  });

  it('does not store a series that fails its check, and says which and why', async () => {
    const { runner, store, saved, failures } = setup({
      sources: {
        world_bank_pink_sheet: new Map([['Aluminum', [{ period: LAST, value: 13109 }]]]),
        bls_ppi: new Map([['WPU1017', [{ period: BEFORE, value: 399.645 }]]]),
      },
      stored: { WB_ALUMINIUM: { period: LAST, value: 3093 } },
    });
    await runner.tick();
    expect(saved.WB_ALUMINIUM).toBeUndefined();
    expect(failures.WB_ALUMINIUM).toContain('was stored as 3093 and now reads 13109');
    expect(failures.WB_COPPER).toBe('the source has no value for it');
    expect(saved.BLS_STEEL_MILL).toBeDefined();
    expect(store.finish).toHaveBeenCalledWith(false, expect.any(String));
  });

  it('closes the turn as failed when the database cannot price, and never throws out of a tick', async () => {
    const { runner, store } = setup();
    store.apply.mockRejectedValueOnce(
      new Error('could not price the materials from the indices: timeout'),
    );
    await expect(runner.tick()).resolves.toBeUndefined();
    expect(store.finish).toHaveBeenCalledWith(
      false,
      'stopped: could not price the materials from the indices: timeout',
    );
  });

  it('is single-flight: a tick that finds one running does nothing', async () => {
    const { runner, store } = setup();
    await Promise.all([runner.tick(), runner.tick()]);
    expect(store.claim).toHaveBeenCalledTimes(1);
  });

  it('starts no timer when switched off', () => {
    process.env.MATERIAL_PRICE_RUNNER = 'off';
    const { runner } = setup();
    const timers = jest.spyOn(global, 'setInterval');
    runner.onModuleInit();
    expect(timers).not.toHaveBeenCalled();
    timers.mockRestore();
    runner.onModuleDestroy();
  });
});
