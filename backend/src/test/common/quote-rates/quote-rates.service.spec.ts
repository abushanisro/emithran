import { ForbiddenException, UnprocessableEntityException } from '@nestjs/common';

import { AuditService } from '../../../common/audit/audit.service';
import { QuoteRatesService } from '../../../common/quote-rates/quote-rates.service';

const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ORG_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const DEFAULT = {
  material_overhead_pct: '2.000',
  process_overhead_pct: '3.000',
  rejection_pct: '2.000',
  sga_pct: '10.000',
  profit_pct: '10.000',
  packing_pct: '3.000',
};
const RATES = {
  materialOverheadPct: 2,
  processOverheadPct: 3,
  rejectionPct: 2,
  sgaPct: 10,
  profitPct: 10,
  packingPct: 3,
};

interface Row {
  organization_id: string | null;
  location: string;
  set_by: string | null;
  reason: string;
  updated_at: string;
  [pct: string]: unknown;
}
const defaultRow = (location: string): Row => ({
  organization_id: null,
  location,
  ...DEFAULT,
  set_by: null,
  reason: 'Default ex-works quote rates',
  updated_at: 't0',
});

function makeService(
  rows: Row[],
  members: Record<string, string[]>,
  admins: Record<string, string[]> = members,
) {
  const calls = {
    rpc: [] as Array<{ fn: string; args: Record<string, unknown>; token: string }>,
  };
  const client = (token: string) => {
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      then: (resolve: (v: unknown) => unknown) =>
        resolve({
          data: rows.filter(
            (r) =>
              r.organization_id === null ||
              (members[token] ?? []).includes(r.organization_id),
          ),
          error: null,
        }),
    };
    return {
      from: () => query,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.rpc.push({ fn, args, token });
        const org = args['p_organization_id'] as string,
          location = args['p_location'] as string;
        if (!(admins[token] ?? []).includes(org))
          return { data: null, error: { code: '42501', message: 'not an admin' } };
        const kept = rows.filter(
          (r) => !(r.organization_id === org && r.location === location),
        );
        rows.length = 0;
        rows.push(...kept);
        if (fn === 'set_factory_quote_rates') {
          rows.push({
            organization_id: org,
            location,
            material_overhead_pct: args['p_material_overhead_pct'],
            process_overhead_pct: args['p_process_overhead_pct'],
            rejection_pct: args['p_rejection_pct'],
            sga_pct: args['p_sga_pct'],
            profit_pct: args['p_profit_pct'],
            packing_pct: args['p_packing_pct'],
            set_by: 'user-a',
            reason: args['p_reason'] as string,
            updated_at: 't1',
          });
        }
        return { data: null, error: null };
      },
    };
  };
  const database = {
    getUserClient: (token: string) => client(token),
    getPrivilegedClient: () => {
      throw new Error('the privileged client must not be used');
    },
  };
  const directory = {
    findByIds: async (ids: string[]) =>
      new Map(ids.map((id) => [id, { email: `${id}@example.com` }])),
  };
  const audited: Array<Record<string, unknown>> = [];
  const auditDatabase = {
    getPrivilegedClient: () => ({
      rpc: async (_fn: string, row: Record<string, unknown>) => {
        audited.push(row);
        return { error: null };
      },
    }),
  };
  return {
    service: new QuoteRatesService(
      database as never,
      directory as never,
      new AuditService(auditDatabase as never),
    ),
    calls,
    audited,
    rows,
  };
}

describe('QuoteRatesService: quote rates per company and per factory', () => {
  it("uses the organization's own rates for a factory for that organization only; others, and its other factories, keep the default", async () => {
    const own: Row = {
      ...defaultRow('India'),
      organization_id: ORG_A,
      profit_pct: '12.500',
      set_by: 'user-a',
      reason: 'FY27 rates',
      updated_at: 't1',
    };
    const { service } = makeService([defaultRow('USA'), defaultRow('India'), own], {
      tokenA: [ORG_A],
      tokenB: [ORG_B],
    });
    expect(await service.forFactory('tokenA', ORG_A, 'India')).toEqual({
      location: 'India',
      rates: { ...RATES, profitPct: 12.5 },
      source: 'organization',
      defaultRates: RATES,
      setBy: 'user-a@example.com',
      reason: 'FY27 rates',
      updatedAt: 't1',
    });
    expect(await service.forFactory('tokenA', ORG_A, 'USA')).toMatchObject({
      source: 'default',
      rates: RATES,
      setBy: null,
      reason: null,
    });
    expect(await service.forFactory('tokenB', ORG_B, 'India')).toMatchObject({
      source: 'default',
      rates: RATES,
    });
  });

  it("without an organization only the defaults apply, never some organization's own rates", async () => {
    const own: Row = {
      ...defaultRow('India'),
      organization_id: ORG_A,
      profit_pct: '12.500',
    };
    const { service } = makeService([defaultRow('India'), own], { tokenA: [ORG_A] });
    expect(await service.forFactory('tokenA', null, 'India')).toMatchObject({
      source: 'default',
      rates: RATES,
    });
  });

  it('lists the factories in the Digital Factory order, each with numbers, not the strings the database returns', async () => {
    const { service } = makeService(
      [defaultRow('Mexico'), defaultRow('USA'), defaultRow('India')],
      { tokenA: [ORG_A] },
    );
    const list = await service.list('tokenA', ORG_A);
    expect(list.map((f) => f.location)).toEqual(['India', 'USA', 'Mexico']);
    expect(list[0]?.rates).toEqual(RATES);
  });

  it('a factory with no rates on file has no rates: nothing is guessed', async () => {
    const { service } = makeService([defaultRow('India')], { tokenA: [ORG_A] });
    expect(await service.forFactory('tokenA', ORG_A, 'Atlantis')).toBeNull();
    expect(await service.forFactory('tokenA', ORG_A, '  ')).toBeNull();
  });

  it("sets the caller's organization's rates through the user client, reads them back at once, and records who changed what", async () => {
    const { service, calls, audited } = makeService([defaultRow('India')], {
      tokenA: [ORG_A],
    });
    await service.set(
      'tokenA',
      ORG_A,
      ' India ',
      { ...RATES, profitPct: 15 },
      'customer contract',
    );
    expect(calls.rpc).toEqual([
      {
        fn: 'set_factory_quote_rates',
        token: 'tokenA',
        args: {
          p_organization_id: ORG_A,
          p_location: 'India',
          p_material_overhead_pct: 2,
          p_process_overhead_pct: 3,
          p_rejection_pct: 2,
          p_sga_pct: 10,
          p_profit_pct: 15,
          p_packing_pct: 3,
          p_reason: 'customer contract',
        },
      },
    ]);
    expect(await service.forFactory('tokenA', ORG_A, 'India')).toMatchObject({
      source: 'organization',
      rates: { ...RATES, profitPct: 15 },
      defaultRates: RATES,
    });
    expect(audited).toHaveLength(1);
    expect(JSON.stringify(audited[0])).toContain('quote_rates.changed');
    expect(JSON.stringify(audited[0])).toContain('customer contract');
  });

  it('refuses rates that are not percentages and a factory with no rates on file, before anything is written', async () => {
    const { service, calls } = makeService([defaultRow('India')], { tokenA: [ORG_A] });
    await expect(
      service.set('tokenA', ORG_A, 'India', { ...RATES, profitPct: 140 }, 'typo'),
    ).rejects.toThrow(UnprocessableEntityException);
    await expect(
      service.set('tokenA', ORG_A, 'Atlantis', RATES, 'no such factory'),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(calls.rpc).toHaveLength(0);
  });

  it('tells a member who is not an admin that only an admin changes the rates', async () => {
    const { service } = makeService([defaultRow('India')], { tokenA: [ORG_A] }, {});
    await expect(
      service.set('tokenA', ORG_A, 'India', RATES, 'not an admin'),
    ).rejects.toThrow(ForbiddenException);
  });

  it("returns a factory to the default by retiring the organization's own row, and does nothing when the default already applies", async () => {
    const own: Row = {
      ...defaultRow('India'),
      organization_id: ORG_A,
      profit_pct: '12.500',
      set_by: 'user-a',
      reason: 'FY27 rates',
    };
    const { service, calls, audited } = makeService(
      [defaultRow('India'), defaultRow('USA'), own],
      { tokenA: [ORG_A] },
    );
    await service.clear('tokenA', ORG_A, 'USA');
    expect(calls.rpc).toHaveLength(0);
    await service.clear('tokenA', ORG_A, 'India');
    expect(calls.rpc.map((c) => c.fn)).toEqual(['clear_factory_quote_rates']);
    expect(await service.forFactory('tokenA', ORG_A, 'India')).toMatchObject({
      source: 'default',
      rates: RATES,
    });
    expect(JSON.stringify(audited[0])).toContain('quote_rates.cleared');
  });
});
