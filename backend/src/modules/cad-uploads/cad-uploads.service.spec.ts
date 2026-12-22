import { createHash } from 'node:crypto';

import { NotFoundException } from '@nestjs/common';

import { CadUploadsService } from './cad-uploads.service';
import { zip } from '../../common/archive/test-zip';

import type { CadUploadRow } from './cad-upload.types';

const BYTES = Buffer.from('ISO-10303-21; a part');
const SHA = createHash('sha256').update(BYTES).digest('hex');
const input = {
  fileName: 'part.step',
  bytes: BYTES,
  bomId: 'bom-1',
  userId: 'user-1',
  organizationId: 'org-1',
  token: 't',
};

const stored = (over: Partial<CadUploadRow> = {}): CadUploadRow => ({
  id: 'up-1',
  organization_id: 'org-1',
  created_by: 'user-1',
  bom_id: 'bom-1',
  held: false,
  approved_at: null,
  project_id: 'proj-1',
  file_name: 'part.step',
  sha256: SHA,
  size_bytes: BYTES.length,
  storage_path: `cad-uploads/org-1/${SHA}.step`,
  status: 'queued',
  attempts: 0,
  materialize_attempts: 0,
  error_code: null,
  error_detail: null,
  result: null,
  created_item_ids: [],
  created_at: '',
  started_at: null,
  finished_at: null,
  source_deleted_at: null,
  ...over,
});

function setup(
  existing: CadUploadRow | null,
  options: { raceOnInsert?: boolean; liveItems?: string[] } = {},
) {
  let row: CadUploadRow | null = existing;
  const calls = {
    storage: [] as string[],
    inserts: 0,
    updates: [] as Record<string, unknown>[],
  };
  const table = {
    select: () => ({
      eq: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
      }),
    }),
    insert: (values: Record<string, unknown>) => ({
      select: () => ({
        single: async () => {
          calls.inserts += 1;
          if (options.raceOnInsert) {
            row = stored({ status: 'queued' });
            return { data: null, error: { code: '23505', message: 'duplicate key' } };
          }
          row = stored(values as Partial<CadUploadRow>);
          return { data: row, error: null };
        },
      }),
    }),
    update: (patch: Record<string, unknown>) => ({
      eq: () => ({
        select: () => ({
          single: async () => {
            calls.updates.push(patch);
            row = { ...(row as CadUploadRow), ...(patch as Partial<CadUploadRow>) };
            return { data: row, error: null };
          },
        }),
      }),
    }),
  };
  const items = {
    select: () => ({
      in: (_column: string, ids: string[]) => ({
        limit: async () => ({
          data: ids
            .filter((id) => (options.liveItems ?? []).includes(id))
            .slice(0, 1)
            .map((id) => ({ id })),
          error: null,
        }),
      }),
    }),
  };
  const admin = {
    from: (name: string) => (name === 'bom_items' ? items : table),
  };
  const objects = {
    put: async (_bucket: string, path: string) => {
      calls.storage.push(path);
    },
  };
  const bomItems = { getProjectIdForBOM: jest.fn(async () => 'proj-1') };
  const runner = { wake: jest.fn() };
  const audit = { recordBestEffort: jest.fn(async () => undefined) };
  const service = new CadUploadsService(
    { getPrivilegedClient: () => admin } as never,
    bomItems as never,
    runner as never,
    audit as never,
    objects as never,
  );
  return { service, calls, bomItems, runner, audit };
}

describe('CadUploadsService.create', () => {
  it('stores a new file once, queues it, and wakes the runner', async () => {
    const { service, calls, runner } = setup(null);
    const { upload, duplicate } = await service.create(input);
    expect(duplicate).toBe(false);
    expect(calls.storage).toEqual([`cad-uploads/org-1/${SHA}.step`]);
    expect(calls.inserts).toBe(1);
    expect(upload.status).toBe('queued');
    expect(runner.wake).toHaveBeenCalledTimes(1);
  });

  it('records a new upload in the audit trail (name and size only), and a repeat of one already on record adds nothing', async () => {
    const fresh = setup(null);
    await fresh.service.create(input);
    expect(fresh.audit.recordBestEffort).toHaveBeenCalledWith({
      action: 'upload.created',
      targetType: 'cad_upload',
      targetId: 'up-1',
      organizationId: 'org-1',
      meta: { fileName: 'part.step', sizeBytes: BYTES.length },
    });
    const repeat = setup(stored({ status: 'done', created_item_ids: ['i1'] }), {
      liveItems: ['i1'],
    });
    await repeat.service.create(input);
    expect(repeat.audit.recordBestEffort).not.toHaveBeenCalled();
  });

  it.each(['queued', 'running', 'done'] as const)(
    'answers the same bytes with the existing %s upload and touches neither storage nor the table',
    async (status) => {
      const { service, calls, runner } = setup(
        stored({ status, created_item_ids: ['i1'] }),
        { liveItems: ['i1'] },
      );
      const { upload, duplicate } = await service.create(input);
      expect(duplicate).toBe(true);
      expect(upload.id).toBe('up-1');
      expect(calls).toEqual({ storage: [], inserts: 0, updates: [] });
      expect(runner.wake).not.toHaveBeenCalled();
    },
  );

  it('retries a failed upload whose original is still stored without sending the bytes again', async () => {
    const { service, calls, runner } = setup(
      stored({ status: 'failed', error_code: 'no_solids' }),
    );
    const { upload, duplicate } = await service.create(input);
    expect(duplicate).toBe(false);
    expect(calls.storage).toEqual([]);
    expect(calls.updates).toEqual([
      expect.objectContaining({
        status: 'queued',
        attempts: 0,
        error_code: null,
        source_deleted_at: null,
      }),
    ]);
    expect(upload.status).toBe('queued');
    expect(runner.wake).toHaveBeenCalled();
  });

  it('stores the file again when a failed upload had its original removed, then retries it', async () => {
    const { service, calls } = setup(
      stored({ status: 'failed', source_deleted_at: '2026-10-01T00:00:00Z' }),
    );
    await service.create(input);
    expect(calls.storage).toEqual([`cad-uploads/org-1/${SHA}.step`]);
    expect(calls.updates[0]).toMatchObject({ status: 'queued', source_deleted_at: null });
  });

  it('returns the earlier result when the upload finished and its items are still in the BOM', async () => {
    const { service, calls } = setup(
      stored({
        status: 'done',
        created_item_ids: ['i1', 'i2'],
        source_deleted_at: '2026-11-05T00:00:00Z',
      }),
      { liveItems: ['i2'] },
    );
    const { duplicate } = await service.create(input);
    expect(duplicate).toBe(true);
    expect(calls.storage).toEqual([]);
    expect(calls.updates).toEqual([]);
  });

  it('imports the same file again when the upload finished but every item it created has been deleted', async () => {
    const { service, calls, runner } = setup(
      stored({
        status: 'done',
        created_item_ids: ['i1', 'i2'],
        materialize_attempts: 1,
        source_deleted_at: '2026-11-05T00:00:00Z',
      }),
      { liveItems: [] },
    );
    const { upload, duplicate } = await service.create(input);
    expect(duplicate).toBe(false);
    expect(calls.storage).toEqual([`cad-uploads/org-1/${SHA}.step`]);
    expect(calls.updates).toEqual([
      expect.objectContaining({
        status: 'queued',
        attempts: 0,
        materialize_attempts: 0,
        source_deleted_at: null,
      }),
    ]);
    expect(upload.status).toBe('queued');
    expect(runner.wake).toHaveBeenCalled();
  });

  it('does not import a file again while its upload is still being processed', async () => {
    for (const status of ['queued', 'running', 'analysed', 'materializing'] as const) {
      const { service, calls } = setup(stored({ status }));
      expect((await service.create(input)).duplicate).toBe(true);
      expect(calls.updates).toEqual([]);
    }
  });

  it('looks for surviving items in batches, so a large upload does not make a request line too long', async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `item-${i}`);
    const { service } = setup(stored({ status: 'done', created_item_ids: ids }), {
      liveItems: ['item-449'],
    });
    expect((await service.create(input)).duplicate).toBe(true);
  });

  it('treats losing a race with an identical upload as a duplicate, not an error', async () => {
    const { service } = setup(null, { raceOnInsert: true });
    const { upload, duplicate } = await service.create(input);
    expect(duplicate).toBe(true);
    expect(upload.id).toBe('up-1');
  });

  it('refuses a bad file before anything is read or stored', async () => {
    const { service, calls, bomItems } = setup(null);
    await expect(
      service.create({ ...input, fileName: 'Gearbox.SLDASM' }),
    ).rejects.toMatchObject({ response: { code: 'native_cad_not_supported' } });
    expect(bomItems.getProjectIdForBOM).not.toHaveBeenCalled();
    expect(calls.storage).toEqual([]);
  });

  it('stores nothing for a BOM the user cannot see', async () => {
    const { service, calls, bomItems } = setup(null);
    bomItems.getProjectIdForBOM.mockRejectedValueOnce(new Error('not found'));
    await expect(service.create(input)).rejects.toThrow('not found');
    expect(calls).toEqual({ storage: [], inserts: 0, updates: [] });
  });
});

describe('CadUploadsService.create with the Rust core (CAD_CORE=rust), which reads every queued upload and refuses a zip with no STEP file', () => {
  const drawings = {
    ...input,
    fileName: 'drawings.zip',
    bytes: zip([
      { name: 'Drawings/bracket.pdf', data: 'x' },
      { name: 'Drawings/notes.txt', data: 'x' },
    ]),
  };
  const models = {
    ...input,
    fileName: 'models.zip',
    bytes: zip([
      { name: 'bracket.step', data: 'ISO-10303-21;' },
      { name: 'bracket.pdf', data: 'x' },
    ]),
  };
  const marked = { status: 'analysed', result: { drawingsOnly: true } };

  afterEach(() => {
    delete process.env.CAD_CORE;
  });

  it("starts a zip of drawings alone past the analyser's queue, marked, where this backend's own runner takes it", async () => {
    process.env.CAD_CORE = 'rust';
    const { service, runner } = setup(null);
    const { upload, duplicate } = await service.create(drawings);
    expect(duplicate).toBe(false);
    expect(upload).toMatchObject(marked);
    expect(runner.wake).toHaveBeenCalledTimes(1);
  });

  it('starts it there again when the same zip is sent after it failed (its BOM had no part yet)', async () => {
    process.env.CAD_CORE = 'rust';
    const { service, calls } = setup(
      stored({
        status: 'failed',
        error_code: 'no_step_files',
        file_name: 'drawings.zip',
      }),
    );
    await service.create(drawings);
    expect(calls.updates).toEqual([
      expect.objectContaining({
        ...marked,
        attempts: 0,
        materialize_attempts: 0,
        error_code: null,
      }),
    ]);
  });

  it('queues every other upload for the analyser: a zip that holds a model, a zip that holds no drawing, a single file', async () => {
    process.env.CAD_CORE = 'rust';
    const neither = {
      ...input,
      fileName: 'notes.zip',
      bytes: zip([
        { name: 'notes.txt', data: 'x' },
        { name: 'cover.x_t', data: 'x' },
        { name: 'cover.pdf', data: 'x' },
      ]),
    };
    for (const sent of [models, neither, input]) {
      const { upload } = await setup(null).service.create(sent);
      expect(upload).toMatchObject({ status: 'queued', result: null });
    }
  });

  it('looks into no zip without the Rust core: the runner here reads every queued upload itself', async () => {
    const { upload } = await setup(null).service.create(drawings);
    expect(upload).toMatchObject({ status: 'queued', result: null });
  });
});

function heldWorld(rows: CadUploadRow[] = []) {
  const storage: string[] = [];
  const query = (
    op: 'select' | 'update' | 'insert',
    payload?: Record<string, unknown>,
  ) => {
    const filters: ((r: CadUploadRow) => boolean)[] = [];
    const matching = () => rows.filter((r) => filters.every((f) => f(r)));
    const finish = (one: boolean) => {
      if (op === 'insert') {
        const made = stored({
          id: `held-${rows.length + 1}`,
          ...(payload as Partial<CadUploadRow>),
        });
        rows.push(made);
        return { data: made, error: null };
      }
      const found = matching();
      if (op === 'update') for (const r of found) Object.assign(r, payload);
      return { data: one ? (found[0] ?? null) : found, error: null };
    };
    const builder: any = {
      eq: (c: keyof CadUploadRow, v: unknown) => {
        filters.push((r) => r[c] === v);
        return builder;
      },
      neq: (c: keyof CadUploadRow, v: unknown) => {
        filters.push((r) => r[c] !== v);
        return builder;
      },
      is: (c: keyof CadUploadRow, v: unknown) => {
        filters.push((r) => r[c] === v);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      select: () => builder,
      maybeSingle: async () => finish(true),
      single: async () => finish(true),
    };
    return builder;
  };
  const table = {
    select: () => query('select'),
    update: (patch: Record<string, unknown>) => query('update', patch),
    insert: (values: Record<string, unknown>) => query('insert', values),
  };
  const client = { from: () => table };
  const objects = {
    put: async (_bucket: string, path: string) => {
      storage.push(path);
    },
  };
  const bomItems = { getProjectIdForBOM: jest.fn(async () => 'proj-9') };
  const runner = { wake: jest.fn() };
  const audit = { recordBestEffort: jest.fn(async () => undefined) };
  const service = new CadUploadsService(
    { getPrivilegedClient: () => client, getUserClient: () => client } as never,
    bomItems as never,
    runner as never,
    audit as never,
    objects as never,
  );
  return { service, rows, storage, bomItems, runner, audit };
}
const held = (over: Partial<CadUploadRow> = {}) =>
  stored({
    id: 'held-1',
    bom_id: null,
    project_id: null,
    held: true,
    status: 'analysed',
    ...over,
  });

describe('CadUploadsService: a held upload (read before it is put in a BOM)', () => {
  it('is stored and queued with no BOM and no BOM check, and the same bytes dropped again by the same person are the same upload', async () => {
    const world = heldWorld();
    const first = await world.service.create({ ...input, bomId: undefined, held: true });
    expect(first.duplicate).toBe(false);
    expect(first.upload).toMatchObject({ bom_id: null, held: true, status: 'queued' });
    expect(world.bomItems.getProjectIdForBOM).not.toHaveBeenCalled();
    expect(world.runner.wake).toHaveBeenCalledTimes(1);
    const again = await world.service.create({ ...input, bomId: undefined, held: true });
    expect(again).toMatchObject({ duplicate: true, upload: { id: first.upload.id } });
    expect(world.storage).toHaveLength(1);
    const other = await world.service.create({
      ...input,
      bomId: undefined,
      held: true,
      userId: 'user-2',
    });
    expect(other.upload.id).not.toBe(first.upload.id);
  });

  it('is put in a BOM the person can see when they approve it, once, and the runner is woken to create its items', async () => {
    const world = heldWorld([held()]);
    const approved = await world.service.approve('held-1', 'bom-7', 'user-1', 't');
    expect(approved).toMatchObject({
      bom_id: 'bom-7',
      project_id: 'proj-9',
      approved_at: expect.any(String),
    });
    expect(world.bomItems.getProjectIdForBOM).toHaveBeenCalledWith(
      'bom-7',
      'user-1',
      't',
    );
    expect(world.runner.wake).toHaveBeenCalledTimes(1);
    expect(world.audit.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'upload.approved',
        meta: { fileName: 'part.step', bomId: 'bom-7' },
      }),
    );
    await expect(
      world.service.approve('held-1', 'bom-7', 'user-1', 't'),
    ).resolves.toMatchObject({ bom_id: 'bom-7' });
    await expect(
      world.service.approve('held-1', 'bom-8', 'user-1', 't'),
    ).rejects.toMatchObject({ response: { code: 'upload_already_approved' } });
  });

  it('is not approved by anyone else, not when its reading failed, and not into a BOM that already has the file', async () => {
    await expect(
      heldWorld([held()]).service.approve('held-1', 'bom-7', 'user-2', 't'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      heldWorld([
        held({ status: 'failed', error_detail: 'no solid in it' }),
      ]).service.approve('held-1', 'bom-7', 'user-1', 't'),
    ).rejects.toMatchObject({
      response: { code: 'upload_failed', message: 'no solid in it' },
    });
    const world = heldWorld([
      held(),
      stored({ id: 'up-old', bom_id: 'bom-7', status: 'done' }),
    ]);
    await expect(
      world.service.approve('held-1', 'bom-7', 'user-1', 't'),
    ).rejects.toMatchObject({ response: { code: 'upload_already_in_bom' } });
    expect(world.rows.find((r) => r.id === 'held-1')?.approved_at).toBeNull();
  });
});

describe("CadUploadsService: the drawings found in an upload's pack (migration 1176)", () => {
  const drawing = {
    id: 'd1',
    upload_id: 'up-1',
    path: 'Pack/cover.pdf',
    paired_by: 'same_name',
    paired_name: 'cover',
    storage_path: 'u/p/2d/cover.pdf',
    bom_item_id: 'item-1',
    reason: null,
  };
  const serviceOver = (answer: { data: unknown; error: { message: string } | null }) => {
    const asked: unknown[][] = [];
    const query = {
      select: (...a: unknown[]) => {
        asked.push(['select', ...a]);
        return query;
      },
      eq: (...a: unknown[]) => {
        asked.push(['eq', ...a]);
        return query;
      },
      order: (...a: unknown[]) => {
        asked.push(['order', ...a]);
        return Promise.resolve(answer);
      },
    };
    const user = {
      from: (table: string) => {
        asked.push(['from', table]);
        return query;
      },
    };
    const privileged = jest.fn();
    const service = new CadUploadsService(
      {
        getPrivilegedClient: privileged,
        getUserClient: (token: string) => {
          asked.push(['as', token]);
          return user;
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, asked, privileged };
  };

  it("are read as the person, so row-level security keeps another organization's out, in the order of their paths", async () => {
    const { service, asked, privileged } = serviceOver({ data: [drawing], error: null });
    await expect(service.drawings('up-1', 'their-token')).resolves.toEqual([drawing]);
    expect(asked).toEqual([
      ['as', 'their-token'],
      ['from', 'cad_upload_drawings'],
      ['select', '*'],
      ['eq', 'upload_id', 'up-1'],
      ['order', 'path', { ascending: true }],
    ]);
    expect(privileged).not.toHaveBeenCalled();
  });

  it('are an addition: when they cannot be read the upload is answered without them', async () => {
    const { service } = serviceOver({
      data: null,
      error: { message: 'relation "cad_upload_drawings" does not exist' },
    });
    await expect(service.drawings('up-1', 't')).resolves.toEqual([]);
  });
});
