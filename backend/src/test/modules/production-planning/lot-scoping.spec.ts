import { NotFoundException } from '@nestjs/common';
import { ProductionEntryService } from '../../../modules/production-planning/services/production-entry.service';
import { RemarkService } from '../../../modules/production-planning/services/remark.service';
import { fakeClient, type Call, type Result } from '../../support/fake-db-client';

jest.mock('@/common/database/database.service', () => ({ DatabaseService: class {} }), {
  virtual: true,
});

const MINE = 'lot-mine';
const entries = (c: Call) => c.table === 'production_entries';

const db = (call: Call): Result => {
  if (call.table === 'production_lots') {
    const id = call.filters.find(([k]) => k === 'id')?.[1];
    return {
      data: id === undefined ? [{ id: MINE }] : id === MINE ? { id: MINE } : null,
      error: null,
    };
  }
  if (entries(call) && call.op === 'select') {
    const id = call.filters.find(([k]) => k === 'id')?.[1];
    if (id === undefined) return { data: [], error: null };
    return {
      data:
        id === 'e-foreign' ? { id, lot_id: 'lot-other' } : { id: 'e-mine', lot_id: MINE },
      error: null,
    };
  }
  if (call.table === 'remarks_and_issues' && call.op === 'select') {
    const id = call.filters.find(([k]) => k === 'id')?.[1];
    if (id === undefined) return { data: [], error: null };
    return {
      data:
        id === 'r-foreign'
          ? { id, lot_id: 'lot-other', created_by: 'u1' }
          : { id: 'r-mine', lot_id: MINE, created_by: 'u1' },
      error: null,
    };
  }
  return { data: [], error: null };
};

const entrySvc = (client: unknown) =>
  new ProductionEntryService({ getUserClient: () => client } as any);
const remarkSvc = (client: unknown) =>
  new RemarkService({ getUserClient: () => client } as any);
const writes = (calls: Call[]) =>
  calls.filter((c) => c.op === 'insert' || c.op === 'update' || c.op === 'delete');

describe("production entries are scoped to the caller's lots", () => {
  it('refuses the summary of a lot the caller cannot see', async () => {
    const { client, calls } = fakeClient(db);
    const s = entrySvc(client);
    await expect(s.getWeeklySummary('lot-other')).rejects.toThrow(NotFoundException);
    expect(calls.filter(entries)).toEqual([]);
  });

  it('hides and keeps an entry whose lot is not visible', async () => {
    const { client, calls } = fakeClient(db);
    const s = entrySvc(client);
    await expect(s.getProductionEntryById('e-foreign')).rejects.toThrow(
      NotFoundException,
    );
    await expect(s.deleteProductionEntry('e-foreign')).rejects.toThrow(NotFoundException);
    expect(writes(calls)).toEqual([]);
  });

  it("still serves the caller's own lot", async () => {
    const { client } = fakeClient(db);
    await expect(
      entrySvc(client).getProductionEntryById('e-mine'),
    ).resolves.toMatchObject({ lotId: MINE });
  });
});

describe("remarks and comments are scoped to the caller's lots", () => {
  it("refuses updates, deletes and comments on a foreign lot's remark", async () => {
    const { client, calls } = fakeClient(db);
    const s = remarkSvc(client);
    await expect(
      s.updateRemark('r-foreign', { title: 'x' } as any, 'u1'),
    ).rejects.toThrow(NotFoundException);
    await expect(s.deleteRemark('r-foreign', 'u1')).rejects.toThrow(NotFoundException);
    await expect(s.getCommentsByRemark('r-foreign')).rejects.toThrow(NotFoundException);
    await expect(
      s.createComment({ remarkId: 'r-foreign', commentText: 'x' } as any, 'u1'),
    ).rejects.toThrow(NotFoundException);
    await expect(s.getRemarksByLot('lot-other')).rejects.toThrow(NotFoundException);
    expect(writes(calls)).toEqual([]);
  });

  it("serves the caller's own lot's remarks", async () => {
    const { client } = fakeClient(db);
    await expect(remarkSvc(client).getRemarksByLot(MINE)).resolves.toEqual([]);
  });
});
