import { RawMaterialsService } from '../../../modules/raw-materials/raw-materials.service';
import { MaterialStockPricesService } from '../../../modules/raw-materials/services/material-stock-prices.service';

const logger = {
  log: () => undefined,
  error: () => undefined,
  warn: () => undefined,
} as never;

function listClient() {
  const asked: { p_keys: string[]; p_location: string }[] = [];
  const row = {
    id: 'm1',
    material_group: 'Ferrous & Non-Ferrous',
    grade: 'Generic Aluminum, ANSI 6061',
    name: 'Aluminum, ANSI 6061',
    cost_india: '4.6392',
  };
  const list: any = new Proxy(
    {},
    {
      get(_t, name: string) {
        if (name === 'then')
          return (resolve: (v: unknown) => void) => {
            resolve({ data: [row], error: null, count: 1 });
          };
        return () => list;
      },
    },
  );
  const client = {
    from: () => ({ select: () => list }),
    rpc: (_name: string, args: { p_keys: string[]; p_location: string }) => {
      asked.push(args);
      return Promise.resolve({
        data: [
          {
            reference_material: 'Aluminum, ANSI 6061',
            priced_forms: args.p_location === 'India' ? 6 : 13,
          },
        ],
        error: null,
      });
    },
  };
  return { client, asked };
}

describe('the stock forms a listed material has priced', () => {
  it('are counted at the USA when the caller names no location, as before', async () => {
    const { client, asked } = listClient();
    const list = await new RawMaterialsService(
      { getUserClient: () => client } as never,
      logger,
    ).findAll({} as never);
    expect(asked).toEqual([{ p_keys: ['Aluminum, ANSI 6061'], p_location: 'USA' }]);
    expect(list.items[0].stockFormsPriced).toBe(13);
  });

  it('are counted at India when the page is set to India', async () => {
    const { client, asked } = listClient();
    const list = await new RawMaterialsService(
      { getUserClient: () => client } as never,
      logger,
    ).findAll({ stockLocation: 'India' } as never);
    expect(asked[0].p_location).toBe('India');
    expect(list.items[0].stockFormsPriced).toBe(6);
  });
});

describe('the stock prices of a material', () => {
  it('carry the month each is as of and since when it is stale, with the source', async () => {
    const material: any = {
      select: () => material,
      eq: () => material,
      maybeSingle: () =>
        Promise.resolve({
          data: { grade: 'Generic Aluminum, ANSI 6061', name: 'Aluminum, ANSI 6061' },
          error: null,
        }),
    };
    const selected: string[] = [];
    const rows = [
      {
        stock_form: 'plate',
        location: 'India',
        price_per_kg: '5.184',
        currency_code: 'USD',
        source: 'Researched 8 Dec 2026, moved by Aluminium, LME (World Bank) to Nov 2026',
        price_as_of: '2026-11-01',
        stale_since: '2027-01-15',
      },
      {
        stock_form: 'plate',
        location: 'USA',
        price_per_kg: '7.438',
        currency_code: 'USD',
        source: 'reference file',
      },
    ];
    const prices: any = new Proxy(
      {},
      {
        get(_t, name: string) {
          if (name === 'then')
            return (resolve: (v: unknown) => void) => {
              resolve({ data: rows, error: null });
            };
          return (...args: unknown[]) => {
            if (name === 'select') selected.push(String(args[0]));
            return prices;
          };
        },
      },
    );
    const client = {
      from: (table: string) => (table === 'raw_materials' ? material : prices),
    };
    const listed = await new MaterialStockPricesService({
      getUserClient: () => client,
    } as never).listForMaterial('m1', 'token');
    expect(selected[0]).toContain('price_as_of, stale_since');
    expect(listed).toEqual([
      {
        stockForm: 'plate',
        location: 'India',
        pricePerKg: 5.184,
        currencyCode: 'USD',
        source: rows[0].source,
        priceAsOf: '2026-11-01',
        staleSince: '2027-01-15',
      },
      {
        stockForm: 'plate',
        location: 'USA',
        pricePerKg: 7.438,
        currencyCode: 'USD',
        source: 'reference file',
        priceAsOf: null,
        staleSince: null,
      },
    ]);
  });
});
