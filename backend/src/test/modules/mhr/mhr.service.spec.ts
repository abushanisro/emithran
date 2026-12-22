import { MHRService } from '../../../modules/mhr/mhr.service';
import { type Logger } from '../../../common/logger/logger.service';
import { type DatabaseService } from '../../../common/database/database.service';
import { type ExchangeRateService } from '../../../common/exchange-rate/exchange-rate.service';
import { type LHRService } from '../../../modules/lhr/lhr.service';

function makeLhrService(
  getEffectiveRate: LHRService['getEffectiveRate'] = jest
    .fn()
    .mockResolvedValue({ rateUsdPerHr: null, source: 'none', sampleSize: 0 }),
): LHRService {
  return { getEffectiveRate } as unknown as LHRService;
}

function makeChainableDatabase(responses: {
  onSelect?: any;
  onInsert?: any;
  onUpdate?: any;
  onLookup?: any;
}) {
  let mode: 'select' | 'insert' | 'update' | null = null;
  const chain: any = {};
  chain.select = jest.fn(() => {
    if (mode === null) mode = 'select';
    return chain;
  });
  chain.eq = jest.fn(() => chain);
  chain.insert = jest.fn((obj: any) => {
    mode = 'insert';
    chain.__insertArg = obj;
    return chain;
  });
  chain.update = jest.fn((obj: any) => {
    mode = 'update';
    chain.__updateArg = obj;
    return chain;
  });
  chain.single = jest.fn(() => {
    if (mode === 'insert') return Promise.resolve(responses.onInsert);
    if (mode === 'update') return Promise.resolve(responses.onUpdate);
    return Promise.resolve(responses.onSelect);
  });
  chain.then = (resolve: any) =>
    resolve(responses.onLookup ?? { data: null, error: null });
  return chain;
}

function makeDatabaseService(responses: {
  onSelect?: any;
  onInsert?: any;
  onUpdate?: any;
  onLookup?: any;
}) {
  const chains: any[] = [];
  const fromMock = jest.fn(() => {
    const c = makeChainableDatabase(responses);
    chains.push(c);
    return c;
  });
  const client = { from: fromMock };
  return {
    service: {
      getClient: jest.fn().mockReturnValue(client),
    } as unknown as DatabaseService,
    chains,
  };
}

function makeExchangeRateService(
  usdPerLocalByCurrency: Record<string, number>,
): ExchangeRateService {
  return {
    getSnapshot: jest.fn().mockResolvedValue({
      convertStrict: (from: string) => usdPerLocalByCurrency[from] ?? 1,
    }),
  } as unknown as ExchangeRateService;
}

const testLogger = {
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
} as unknown as Logger;

describe('MHRService canonical MHR (Direct OH + Indirect OH)', () => {
  it('create(): total_machine_hour_rate = direct + indirect for a USD location, ignoring a submitted manualMHRValue', async () => {
    const { service: databaseService, chains } = makeDatabaseService({
      onInsert: { data: { id: 'new-id', location: 'USA', currency: 'USD' }, error: null },
    });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    await service.create(
      {
        machineName: 'Test Laser',
        location: 'USA',
        commodityCode: 'FL',
        directOverheadRate: 6.35,
        indirectOverheadRate: 14.6,
        usdLhrTotal: 36.3,
        isManualEntry: true,
        manualMHRValue: 999,
      } as any,
      'user-1',
      'token',
      'org-1',
    );

    const insertArg = chains[0].__insertArg;
    expect(insertArg.total_machine_hour_rate).toBeCloseTo(20.95, 2);
    expect(insertArg.manual_mhr_value).toBeCloseTo(20.95, 2);
  });

  it("create(): the new machine carries the caller's organization, and is priced at that organization's rates", async () => {
    const { service: databaseService, chains } = makeDatabaseService({
      onInsert: { data: { id: 'new-id', location: 'USA', currency: 'USD' }, error: null },
    });
    const exchange = makeExchangeRateService({ USD: 1 });
    const service = new MHRService(
      databaseService,
      testLogger,
      exchange,
      makeLhrService(),
    );

    const machine = {
      machineName: 'Our own 5 axis',
      location: 'USA',
      commodityCode: 'CNC',
      directOverheadRate: 30,
      indirectOverheadRate: 12,
      usdLhrTotal: 20,
      isManualEntry: true,
    };
    await service.create(
      machine as unknown as Parameters<MHRService['create']>[0],
      'user-1',
      'token',
      'org-1',
    );

    const inserted = (chains[0] as { __insertArg: Record<string, unknown> }).__insertArg;
    expect(inserted).toMatchObject({ user_id: 'user-1', organization_id: 'org-1' });
    expect((exchange.getSnapshot as jest.Mock).mock.calls[0]).toEqual(['token', 'org-1']);
  });

  it("create(): FX-converts the USD Direct+Indirect sum into the record's local currency (India/INR)", async () => {
    const { service: databaseService, chains } = makeDatabaseService({
      onInsert: {
        data: { id: 'new-id', location: 'India', currency: 'INR' },
        error: null,
      },
    });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ INR: 0.012 }),
      makeLhrService(),
    );

    await service.create(
      {
        machineName: 'Test Press Brake',
        location: 'India',
        commodityCode: 'PB',
        directOverheadRate: 6.35,
        indirectOverheadRate: 14.6,
        usdLhrTotal: 10,
        isManualEntry: true,
        manualMHRValue: 1,
      } as any,
      'user-1',
      'token',
      'org-1',
    );

    const insertArg = chains[0].__insertArg;
    expect(insertArg.total_machine_hour_rate).toBeCloseTo(1745.83, 1);
    expect(insertArg.manual_mhr_value).toBeCloseTo(1745.83, 1);
  });

  it('update(): recomputes total_machine_hour_rate from the patched Direct/Indirect OH, not the old total', async () => {
    const existingRow = {
      id: '11111111-1111-4111-8111-111111111111',
      location: 'USA',
      currency: 'USD',
      direct_overhead_rate: 6.35,
      indirect_overhead_rate: 14.6,
      direct_overhead_source: 'shop_override',
      indirect_overhead_source: 'shop_override',
      total_machine_hour_rate: 20.95,
      manual_mhr_value: 20.95,
      is_manual_entry: true,
      calculations: JSON.stringify({ totalMachineHourRate: 20.95 }),
    };
    const { service: databaseService, chains } = makeDatabaseService({
      onSelect: { data: existingRow, error: null },
      onUpdate: { data: { ...existingRow, location: 'USA' }, error: null },
    });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    await service.update(
      existingRow.id,
      { indirectOverheadRate: 20, isManualEntry: true, manualMHRValue: 999 } as any,
      'user-1',
      'token',
    );

    const updateArg = chains[1].__updateArg;
    expect(updateArg.total_machine_hour_rate).toBeCloseTo(26.35, 2);
    expect(updateArg.manual_mhr_value).toBeCloseTo(26.35, 2);
  });

  it('update(): preserves the existing total_machine_hour_rate when a row has no Direct/Indirect OH on file at all (documented gap), instead of zeroing it', async () => {
    const existingRow = {
      id: '22222222-2222-4222-8222-222222222222',
      location: 'USA',
      currency: 'USD',
      direct_overhead_rate: null,
      indirect_overhead_rate: null,
      direct_overhead_source: null,
      indirect_overhead_source: null,
      total_machine_hour_rate: 1500,
      manual_mhr_value: null,
      is_manual_entry: false,
      calculations: JSON.stringify({ totalMachineHourRate: 1500 }),
    };
    const { service: databaseService, chains } = makeDatabaseService({
      onSelect: { data: existingRow, error: null },
      onUpdate: { data: { ...existingRow }, error: null },
    });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    await service.update(
      existingRow.id,
      { operators: 2, isManualEntry: true, manualMHRValue: 1500 } as any,
      'user-1',
      'token',
    );

    const updateArg = chains[1].__updateArg;
    expect(updateArg.total_machine_hour_rate).toBe(1500);
    expect(updateArg.manual_mhr_value).toBe(1500);
  });
});

describe('MHRService labor rate resolution (LHR wiring completion)', () => {
  it('create(): resolves labor rate via LHRService.getEffectiveRate (shop average) when usdLhrTotal is not explicitly provided', async () => {
    const { service: databaseService, chains } = makeDatabaseService({
      onInsert: { data: { id: 'new-id', location: 'USA', currency: 'USD' }, error: null },
    });
    const getEffectiveRate = jest
      .fn()
      .mockResolvedValue({ rateUsdPerHr: 28.5, source: 'shop_average', sampleSize: 4 });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(getEffectiveRate),
    );

    await service.create(
      {
        machineName: 'Test Laser',
        location: 'USA',
        processGroup: 'Laser Cutting',
        commodityCode: 'FL',
        directOverheadRate: 6.35,
        indirectOverheadRate: 14.6,
        isManualEntry: true,
        manualMHRValue: 999,
      } as any,
      'user-1',
      'token',
      'org-1',
    );

    expect(getEffectiveRate).toHaveBeenCalledWith('USA', 'Laser Cutting', 'token');
    const insertArg = chains[1].__insertArg;
    expect(insertArg.usd_lhr_total).toBe(28.5);
    expect(insertArg.labor_rate_source).toBe('lhr_shop_avg');
  });

  it('create(): falls back to the generic per-machine-name catalog benchmark for labor rate only when LHRService has nothing on file', async () => {
    const { service: databaseService, chains } = makeDatabaseService({
      onInsert: { data: { id: 'new-id', location: 'USA', currency: 'USD' }, error: null },
      onLookup: {
        data: [
          {
            key: 'sm-1',
            raw: {
              name: 'Test Laser',
              direct_overhead_rate_usd_hr: 5,
              indirect_overhead_rate_usd_hr: 10,
              labor_rate_usd_hr: 42,
            },
          },
        ],
        error: null,
      },
    });
    const getEffectiveRate = jest
      .fn()
      .mockResolvedValue({ rateUsdPerHr: null, source: 'none', sampleSize: 0 });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(getEffectiveRate),
    );

    await service.create(
      {
        machineName: 'Test Laser',
        location: 'USA',
        processGroup: 'Laser Cutting',
        commodityCode: 'FL',
        directOverheadRate: 6.35,
        indirectOverheadRate: 14.6,
        isManualEntry: true,
        manualMHRValue: 999,
      } as any,
      'user-1',
      'token',
      'org-1',
    );

    expect(getEffectiveRate).toHaveBeenCalledWith('USA', 'Laser Cutting', 'token');
    const insertArg = chains[1].__insertArg;
    expect(insertArg.usd_lhr_total).toBe(42);
    expect(insertArg.labor_rate_source).toBe('benchmark');
  });

  it('create(): labor rate resolves to null/no_rate — never a fabricated $0 — when neither LHRService nor the catalog have anything on file (direct/indirect overhead are unaffected, since they were explicitly provided)', async () => {
    const { service: databaseService, chains } = makeDatabaseService({
      onInsert: { data: { id: 'new-id', location: 'USA', currency: 'USD' }, error: null },
      onLookup: { data: [], error: null },
    });
    const getEffectiveRate = jest
      .fn()
      .mockResolvedValue({ rateUsdPerHr: null, source: 'none', sampleSize: 0 });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(getEffectiveRate),
    );

    await service.create(
      {
        machineName: 'Totally Unknown Machine',
        location: 'USA',
        processGroup: 'Laser Cutting',
        commodityCode: 'FL',
        directOverheadRate: 6.35,
        indirectOverheadRate: 14.6,
        isManualEntry: true,
        manualMHRValue: 999,
      } as any,
      'user-1',
      'token',
      'org-1',
    );

    const insertArg = chains[1].__insertArg;
    expect(insertArg.usd_lhr_total).toBeNull();
    expect(insertArg.labor_rate_source).toBe('no_rate');
  });

  it('create(): refuses to persist a fabricated total_machine_hour_rate when neither direct nor indirect overhead has any real or benchmark value on file', async () => {
    const { service: databaseService } = makeDatabaseService({
      onInsert: { data: { id: 'new-id', location: 'USA', currency: 'USD' }, error: null },
      onLookup: { data: [], error: null },
    });
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    await expect(
      service.create(
        {
          machineName: 'Totally Unknown Machine',
          location: 'USA',
          processGroup: 'Laser Cutting',
          commodityCode: 'FL',
          isManualEntry: true,
          manualMHRValue: 999,
        } as any,
        'user-1',
        'token',
        'org-1',
      ),
    ).rejects.toThrow(/No real value or industry benchmark data exists/);
  });
});

describe('MHRService.removeAll', () => {
  it('scopes the delete to the calling user_id, not every user', async () => {
    const eqMock = jest.fn().mockReturnThis();
    const selectMock = jest
      .fn()
      .mockResolvedValue({ data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], error: null });
    const deleteMock = jest.fn().mockReturnValue({ eq: eqMock, select: selectMock });
    const fromMock = jest.fn().mockReturnValue({ delete: deleteMock });
    const adminClient = { from: fromMock };

    const databaseService = {
      getUserClient: jest.fn().mockReturnValue(adminClient),
    } as unknown as DatabaseService;

    const service = new MHRService(
      databaseService,
      { log: jest.fn(), error: jest.fn() } as unknown as Logger,
      {} as unknown as ExchangeRateService,
      makeLhrService(),
    );

    const result = await service.removeAll('user-456', 'token');

    expect(fromMock).toHaveBeenCalledWith('mhr_records');
    expect(eqMock).toHaveBeenCalledWith('user_id', 'user-456');
    expect(result).toEqual({ deleted: 3 });
  });
});

function makeCategoriesDatabase(rows: any[]) {
  const rpc = jest.fn().mockResolvedValue({ data: rows, error: null });
  return {
    service: {
      getClient: jest.fn().mockReturnValue({ rpc }),
    } as unknown as DatabaseService,
    rpc,
  };
}

describe('MHRService.getDistinctCategoriesWithClass', () => {
  it('pairs a benchmark_source_key-derived category with its real machine_class, closing the "Inspection" bug', async () => {
    const { service: databaseService } = makeCategoriesDatabase([
      {
        benchmark_source_key: 'Inspection:CMM Machine',
        machine_class: 'cmm',
        process_group: 'Machining',
      },
      {
        benchmark_source_key: 'Inspection:Manual Inspection Bench',
        machine_class: 'cmm',
        process_group: 'Machining',
      },
    ]);
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    const result = await service.getDistinctCategoriesWithClass('token');

    expect(result).toEqual([{ category: 'Inspection', machineClass: 'cmm' }]);
  });

  it('pairs a machine_class-fallback category (no benchmark key) with that same real machine_class', async () => {
    const { service: databaseService } = makeCategoriesDatabase([
      {
        benchmark_source_key: null,
        machine_class: 'gun_drill',
        process_group: 'Machining',
      },
    ]);
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    const result = await service.getDistinctCategoriesWithClass('token');

    expect(result).toEqual([{ category: 'Gun Drill', machineClass: 'gun_drill' }]);
  });

  it('scopes to the given process group exactly like getDistinctCategories already did', async () => {
    const { service: databaseService } = makeCategoriesDatabase([
      {
        benchmark_source_key: 'Inspection:CMM Machine',
        machine_class: 'cmm',
        process_group: 'Machining',
      },
      {
        benchmark_source_key: null,
        machine_class: 'fiber_laser',
        process_group: 'Sheet Metal',
      },
    ]);
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    const result = await service.getDistinctCategoriesWithClass('token', 'Machining');

    expect(result).toEqual([{ category: 'Inspection', machineClass: 'cmm' }]);
  });

  it('getDistinctCategories (legacy string[] shape) is unchanged by the refactor', async () => {
    const { service: databaseService } = makeCategoriesDatabase([
      {
        benchmark_source_key: 'Inspection:CMM Machine',
        machine_class: 'cmm',
        process_group: 'Machining',
      },
      {
        benchmark_source_key: null,
        machine_class: 'gun_drill',
        process_group: 'Machining',
      },
    ]);
    const service = new MHRService(
      databaseService,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

    const result = await service.getDistinctCategories('token', 'Machining');

    expect(result).toEqual(['Gun Drill', 'Inspection']);
  });
});

describe('MHRService.engineHourRate (the rate of a machine with no stored rate, for the cost engines)', () => {
  const service = () =>
    new MHRService(
      makeDatabaseService({}).service,
      testLogger,
      makeExchangeRateService({ USD: 1 }),
      makeLhrService(),
    );

  it('prices a row from its landed cost, and says which inputs it had to assume (a seeded furnace has the cost and little else)', () => {
    const r = service().engineHourRate({
      id: 'f1',
      machine_name: 'Induction Furnace',
      location: 'USA',
      currency: 'USD',
      landed_machine_cost: 8700,
    });
    expect(r.ratePerHr).toBeGreaterThan(0);
    expect(r.assumedDefaults.join(' ')).toMatch(/paybackPeriodYears/);
  });

  it('a dearer machine costs more per hour', () => {
    const cheap = service().engineHourRate({
      id: 'a',
      location: 'USA',
      currency: 'USD',
      landed_machine_cost: 8700,
    });
    const dear = service().engineHourRate({
      id: 'b',
      location: 'USA',
      currency: 'USD',
      landed_machine_cost: 87000,
    });
    expect(dear.ratePerHr).toBeGreaterThan(cheap.ratePerHr);
  });

  it('a row with no landed cost says so: its ownership costs are 0, never invented', () => {
    const r = service().engineHourRate({
      id: 'c',
      machine_name: 'No cost',
      location: 'USA',
      currency: 'USD',
    });
    expect(r.assumedDefaults.join(' ')).toMatch(/landedMachineCost missing/);
  });
});
