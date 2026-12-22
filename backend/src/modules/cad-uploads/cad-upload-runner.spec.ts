import { createHash } from 'node:crypto';

import { CadUploadRunner } from './cad-upload-runner';
import { PackDrawingsService } from './pack-drawings.service';
import { zip, type TestEntry } from '../../common/archive/test-zip';
import * as heavyWork from '../../common/heavy-work/heavy-work';
import { cadEngineHttp } from '../../common/resilience/engine-http';
import * as telemetryMetrics from '../../telemetry/metrics';

import type { AssemblyReport } from './assembly-report';
import type { CadUploadRow } from './cad-upload.types';

jest.setTimeout(60_000);

const STEP = Buffer.from('ISO-10303-21;');

const report = (): AssemblyReport => ({
  schema_version: 1,
  units: 'mm',
  status: 'complete',
  inputs: [{ file: 'gear.step', status: 'ok', inside: null }],
  problems: [],
  parts: [
    {
      id: '0:1',
      name: 'Gear',
      file: 'gear.step',
      quantity_total: 1,
      volume_mm3: 1000,
      surface_area_mm2: 600,
      bounding_box: { length: 20, width: 10, height: 5, diagonal: 23 },
    },
  ],
  assembly: [
    {
      definition: '0:1',
      name: 'Gear',
      kind: 'part',
      quantity: 1,
      file: 'gear.step',
      children: [],
    },
  ],
});

const asmReport = (): AssemblyReport => ({
  ...report(),
  assembly: [
    {
      definition: '0:1',
      name: 'Top',
      kind: 'assembly',
      quantity: 1,
      file: 'gear.step',
      children: [
        {
          definition: '0:2',
          name: 'Box',
          kind: 'part',
          quantity: 2,
          file: 'gear.step',
          children: [],
        },
        {
          definition: '0:3',
          name: 'Cyl',
          kind: 'part',
          quantity: 1,
          file: 'gear.step',
          children: [],
        },
      ],
    },
  ],
});

const row = (over: Partial<CadUploadRow> = {}): CadUploadRow => ({
  id: 'aaaaaa-1',
  organization_id: 'org',
  created_by: 'user',
  bom_id: 'bom',
  held: false,
  approved_at: null,
  project_id: 'proj',
  file_name: 'gear.step',
  sha256: 'h',
  size_bytes: 13,
  storage_path: 'cad-uploads/org/h.step',
  status: 'running',
  attempts: 1,
  materialize_attempts: 0,
  error_code: null,
  error_detail: null,
  result: null,
  created_item_ids: [],
  created_at: '',
  started_at: '',
  finished_at: null,
  source_deleted_at: null,
  ...over,
});

interface BomPartRow {
  id: string;
  name: string;
  part_number: string | null;
  parent_item_id: string | null;
  quantity: number;
  file_3d_path: string | null;
  file_step_path: string | null;
  file_2d_path: string | null;
}
const inBom = (id: string, name: string, over: Partial<BomPartRow> = {}): BomPartRow => ({
  id,
  name,
  part_number: null,
  parent_item_id: null,
  quantity: 1,
  file_3d_path: null,
  file_step_path: null,
  file_2d_path: null,
  ...over,
});

function setup(
  claimed: CadUploadRow | null,
  expired: { id: string; storage_path: string }[] = [],
  heldExpired: CadUploadRow[] = [],
  drawingsOnRecord: Record<string, unknown>[] = [],
  bomParts: BomPartRow[] = [],
) {
  const updates: Record<string, unknown>[] = [];
  const removed: string[][] = [];
  let claims = 0;
  let rpcCalls = 0;
  const rpcNames: string[] = [];
  const downloads: string[] = [];
  const sweep: any = {
    eq: () => sweep,
    is: () => sweep,
    in: () => sweep,
    lt: () => sweep,
    limit: async () => ({ data: expired, error: null }),
  };
  const heldSweep: any = {
    eq: () => heldSweep,
    is: () => heldSweep,
    in: () => heldSweep,
    lt: () => heldSweep,
    limit: async () => ({ data: heldExpired, error: null }),
  };
  const deleted: string[] = [];
  const sharing = { rows: [] as { id: string }[] };
  const shareLookup: any = {
    eq: () => shareLookup,
    neq: () => shareLookup,
    is: () => shareLookup,
    limit: async () => ({ data: sharing.rows, error: null }),
  };
  const drawingRows: Record<string, unknown>[] = [...drawingsOnRecord];
  const drawingsTable = {
    select: () => ({
      eq: (_c: string, id: string) => {
        const found = {
          data: drawingRows.filter((r) => r.upload_id === id),
          error: null,
        };
        return {
          then: (resolve: (answer: typeof found) => unknown) => resolve(found),
          order: () => Promise.resolve(found),
        };
      },
    }),
    delete: () => ({
      eq: (_c: string, id: string) => {
        for (let i = drawingRows.length - 1; i >= 0; i--)
          if (drawingRows[i].upload_id === id) drawingRows.splice(i, 1);
        return Promise.resolve({ error: null });
      },
    }),
    insert: (rows: Record<string, unknown>[]) => {
      drawingRows.push(...rows);
      return Promise.resolve({ error: null });
    },
  };
  const partsRead = { times: 0, fails: false };
  const partsTable = {
    select: () => ({
      eq: () => ({
        order: () => ({
          order: () => ({
            range: (from: number, to: number) => {
              partsRead.times += 1;
              return Promise.resolve(
                partsRead.fails
                  ? { data: null, error: { message: 'database down' } }
                  : { data: bomParts.slice(from, to + 1), error: null },
              );
            },
          }),
        }),
      }),
    }),
  };
  const admin = {
    rpc: async (name: string) => {
      rpcNames.push(name);
      rpcCalls += 1;
      return { data: claimed && claims++ === 0 ? [claimed] : [], error: null };
    },
    from: (table: string) =>
      table === 'cad_upload_drawings'
        ? drawingsTable
        : table === 'bom_items'
          ? partsTable
          : {
              update: (patch: Record<string, unknown>) => ({
                eq: async () => {
                  updates.push(patch);
                  return { error: null };
                },
              }),
              select: (columns: string) =>
                columns === '*' ? heldSweep : columns === 'id' ? shareLookup : sweep,
              delete: () => ({
                eq: (_c: string, id: string) => ({
                  is: async () => {
                    deleted.push(id);
                    return { error: null };
                  },
                }),
              }),
            },
  };
  const stored = new Map<string, string>();
  const objects = {
    get: async (_bucket: string, path: string): Promise<Buffer> => {
      downloads.push(path);
      return Buffer.from(STEP);
    },
    put: async (_bucket: string, path: string, bytes: Buffer) => {
      stored.set(path, bytes.toString());
    },
    remove: async (_bucket: string, paths: string[]) => {
      removed.push(paths);
    },
  };
  let next = 0;
  const bomItems = {
    createForUpload: jest.fn(async () => ({ id: `item-${++next}` })),
    deleteItemsForUpload: jest.fn(async (_ids: string[]): Promise<string[]> => []),
    setFile3dPathForUpload: jest.fn(async () => undefined),
    setFile2dPathForUpload: jest.fn(
      (_id: string, _path: string, _parsed?: Record<string, unknown>) =>
        Promise.resolve(),
    ),
  };
  const files = {
    uploadFile: jest.fn(
      async (
        file: { originalname: string },
        type: string,
        _user: string,
        _project: string,
        itemId: string,
      ) => ({
        storagePath:
          type === '2d' ? `bom/${itemId}/2d/${file.originalname}` : 'bom/path.step',
      }),
    ),
    removeUnreferencedFiles: jest.fn(async (_paths: string[]) => 0),
    download: jest.fn((_path: string): Promise<Buffer | null> => Promise.resolve(null)),
  };
  const audit = { recordBestEffort: jest.fn(async () => undefined) };
  const database = { getPrivilegedClient: () => admin };
  const drawings = new PackDrawingsService(
    database as never,
    bomItems as never,
    files as never,
    objects as never,
  );
  const runner = new CadUploadRunner(
    database as never,
    bomItems as never,
    files as never,
    audit as never,
    objects as never,
    drawings,
  );
  return {
    runner,
    updates,
    removed,
    bomItems,
    files,
    audit,
    objects,
    drawingRows,
    rpcCalls: () => rpcCalls,
    rpcNames,
    downloads,
    stored,
    deleted,
    partsRead,
    sharing,
  };
}

const asArrived = (data: AssemblyReport): AssemblyReport =>
  JSON.parse(JSON.stringify(data).replace(/gear\.step/g, '0000_gear.step'));
const engineAnswers = (data: unknown, partsZip?: Buffer) =>
  jest.spyOn(cadEngineHttp, 'post').mockImplementation((async (url: string) => ({
    data: url.endsWith('/assembly/parts') ? partsZip : asArrived(data as AssemblyReport),
  })) as never);
const partsZip = () =>
  zip([
    { name: '0_2.step', data: 'ISO-10303-21; box' },
    { name: '0_3.step', data: 'ISO-10303-21; cyl' },
  ]);
const engineFails = (status: number | undefined, detail?: string) =>
  jest
    .spyOn(cadEngineHttp, 'post')
    .mockRejectedValue(
      Object.assign(
        new Error('engine'),
        status ? { response: { status, data: { detail } } } : {},
      ),
    );
const engineError = (status: number, body: unknown = {}) =>
  Object.assign(new Error('engine'), {
    response: { status, data: Buffer.from(JSON.stringify(body)), headers: {} },
  });
const XT_REPORT = {
  faces: 25,
  max_tolerance_mm: 0.0001,
  source_tolerance_mm: 0,
  fillets_approximated: 2,
  written_by: 'SOLIDWORKS 2021-2021301',
  volume_mm3: 141.6985,
};
const STL_REPORT = {
  format: 'stl',
  unit: 'mm',
  triangles: 1760,
  faces: 43,
  faces_by_kind: { cone: 4, cylinder: 22, free: 2, plane: 15 },
  edges_by_kind: { circle: 29, line: 52 },
  bodies: 1,
  cavities: 0,
  volume_mm3: 15209.03,
  mesh_volume_mm3: 15208.89,
  max_tolerance_mm: 0.0182,
  pieces_left_flat: 12,
};

function engineConverts(
  data: unknown,
  options: { refuses?: Record<string, string>; reader?: boolean } = {},
) {
  const calls: { route: string; names: string[] }[] = [];
  jest.spyOn(cadEngineHttp, 'post').mockImplementation((async (
    url: string,
    form: { getBuffer(): Buffer },
  ) => {
    const names = [
      ...form
        .getBuffer()
        .toString('latin1')
        .matchAll(/filename="([^"]+)"/g),
    ].map((m) => m[1]!);
    const route = url.slice(url.indexOf('/', url.indexOf('//') + 2));
    calls.push({ route, names });
    if (route !== '/convert/parasolid-to-step' && route !== '/convert/mesh-to-step')
      return { data: asArrived(data as AssemblyReport) };
    if (options.reader === false)
      throw route === '/convert/mesh-to-step'
        ? engineError(404, { detail: 'Not Found' })
        : engineError(501, {
            detail: {
              code: 'no_reader',
              message: 'This build of the CAD engine has no Parasolid reader.',
            },
          });
    const refusal = options.refuses?.[names[0]!];
    if (refusal)
      throw engineError(422, { detail: { code: 'not_a_solid', message: refusal } });
    return {
      data: Buffer.from(`ISO-10303-21; made from ${names[0]}`),
      headers: {
        'x-conversion-report': JSON.stringify(
          route === '/convert/mesh-to-step' ? STL_REPORT : XT_REPORT,
        ),
      },
    };
  }) as never);
  return calls;
}
const last = (updates: Record<string, unknown>[]) =>
  [...updates].reverse().find((u) => 'status' in u)!;

afterEach(() => jest.restoreAllMocks());

describe('CadUploadRunner', () => {
  it('creates the tree parents first, attaches a single-part file, and records the result', async () => {
    engineAnswers(report());
    const { runner, updates, bomItems, files } = setup(row());
    await runner.tick();
    expect(bomItems.createForUpload).toHaveBeenCalledTimes(1);
    const [dto] = (
      bomItems.createForUpload.mock.calls as unknown as [Record<string, unknown>][]
    )[0]!;
    expect(dto).toMatchObject({ volume: 1000, surfaceArea: 600, maxLength: 20 });
    expect(files.uploadFile).toHaveBeenCalledTimes(1);
    expect(bomItems.setFile3dPathForUpload).toHaveBeenCalledWith(
      'item-1',
      'bom/path.step',
    );
    expect(last(updates)).toMatchObject({
      status: 'done',
      result: { report: report(), skipped: [] },
    });
  });

  it('hangs the loose parts of a zip from a main assembly named after the zip, and records the tree as it created it', async () => {
    const two = report();
    two.assembly = [
      two.assembly[0]!,
      { ...two.assembly[0]!, definition: '0:2', name: 'Shaft' },
    ];
    engineAnswers(two);
    const { runner, updates, bomItems } = setup(row({ file_name: 'liner.zip' }));
    (runner as any).objects.get = async () => zip([{ name: 'a/gear.step', data: STEP }]);
    await runner.tick();
    const dtos = (
      bomItems.createForUpload.mock.calls as unknown as [Record<string, unknown>][]
    ).map(([d]) => d);
    expect(dtos.map((d) => [d.name, d.itemType, d.parentItemId])).toEqual([
      ['liner', 'assembly', undefined],
      ['Gear', 'child_part', 'item-1'],
      ['Shaft', 'child_part', 'item-1'],
    ]);
    const saved = (last(updates) as { result: { report: AssemblyReport } }).result.report;
    expect(saved.assembly.map((n) => [n.name, n.children.map((c) => c.name)])).toEqual([
      ['liner', ['Gear', 'Shaft']],
    ]);
  });

  it('links children to their parent and gives parts that exist only inside the assembly file their own exported STEP', async () => {
    const post = engineAnswers(asmReport(), partsZip());
    const { runner, bomItems, files } = setup(row());
    await runner.tick();
    const dtos = (
      bomItems.createForUpload.mock.calls as unknown as [Record<string, unknown>][]
    ).map(([d]) => d);
    expect(dtos.map((d) => [d.name, d.parentItemId, d.quantity])).toEqual([
      ['Top', undefined, 1],
      ['Box', 'item-1', 2],
      ['Cyl', 'item-1', 1],
    ]);
    const exportCall = post.mock.calls.find(([url]) =>
      String(url).endsWith('/assembly/parts'),
    )!;
    expect(
      JSON.parse(
        (exportCall[1] as { _streams: unknown[] })._streams
          .map(String)
          .join('')
          .match(/\[".*?\]/)![0],
      ),
    ).toEqual(['0:2', '0:3']);
    const uploaded = (
      files.uploadFile.mock.calls as unknown as [
        { originalname: string; buffer: Buffer },
        string,
        string,
        string,
        string,
      ][]
    ).map(([f, , , , item]) => [f.originalname, f.buffer.toString(), item]);
    expect(uploaded).toEqual([
      ['Box.step', 'ISO-10303-21; box', 'item-2'],
      ['Cyl.step', 'ISO-10303-21; cyl', 'item-3'],
    ]);
    expect(bomItems.setFile3dPathForUpload).toHaveBeenCalledTimes(2);
  });

  it("sends every file under a unique name and maps the engine's answer back to the original paths, so same-named files in different folders do not collide", async () => {
    const post = engineAnswers(report());
    const { runner, updates } = setup(row());
    await runner.tick();
    const form = post.mock.calls[0]![1] as { _streams: unknown[] };
    expect(form._streams.map(String).join('')).toContain('filename="0000_gear.step"');
    expect(last(updates)).toMatchObject({
      result: {
        report: { assembly: [{ file: 'gear.step' }], parts: [{ file: 'gear.step' }] },
      },
    });
  });

  it('does not ask the engine to export anything when every part already has its own file', async () => {
    const post = engineAnswers(report());
    const { runner } = setup(row());
    await runner.tick();
    expect(
      post.mock.calls.map(([url]) => String(url).split('/').slice(-2).join('/')),
    ).toEqual(['analyze/assembly']);
  });

  it("fails the upload with the engine's own words when it refuses the part export", async () => {
    jest.spyOn(cadEngineHttp, 'post').mockImplementation((async (url: string) => {
      if (!url.endsWith('/assembly/parts')) return { data: asmReport() };
      throw Object.assign(new Error('400'), {
        response: {
          status: 400,
          data: Buffer.from(
            JSON.stringify({ detail: 'No such part in the uploaded files: 0:2' }),
          ),
        },
      });
    }) as never);
    const { runner, updates } = setup(row());
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'engine_rejected',
      error_detail: 'No such part in the uploaded files: 0:2',
    });
  });

  it('removes everything it created and requeues when item creation fails midway', async () => {
    engineAnswers(asmReport(), partsZip());
    const { runner, updates, bomItems } = setup(row());
    bomItems.createForUpload
      .mockResolvedValueOnce({ id: 'item-1' } as never)
      .mockRejectedValueOnce(new Error('db down'));
    await runner.tick();
    expect(bomItems.deleteItemsForUpload).toHaveBeenCalledWith(['item-1']);
    expect(updates).toContainEqual({ created_item_ids: [] });
    expect(last(updates)).toMatchObject({ status: 'queued', error_detail: 'db down' });
  });

  it('removes what an earlier attempt created before it starts again', async () => {
    engineAnswers(report());
    const { runner, bomItems } = setup(
      row({ attempts: 2, created_item_ids: ['old-1', 'old-2'] }),
    );
    await runner.tick();
    expect(bomItems.deleteItemsForUpload).toHaveBeenCalledWith(['old-1', 'old-2']);
  });

  it('removes the stored 3D files nothing references any more, and a storage failure does not stop the upload', async () => {
    engineAnswers(report());
    const { runner, bomItems, files, updates } = setup(
      row({ attempts: 2, created_item_ids: ['old-1', 'old-2'] }),
    );
    bomItems.deleteItemsForUpload.mockResolvedValue(['bom/old-1.step', 'bom/old-2.step']);
    files.removeUnreferencedFiles.mockRejectedValueOnce(new Error('storage down'));
    await runner.tick();
    expect(files.removeUnreferencedFiles).toHaveBeenCalledWith([
      'bom/old-1.step',
      'bom/old-2.step',
    ]);
    expect(last(updates)).toMatchObject({ status: 'done' });
  });

  it("records a finished upload in the audit trail, as the system, for the uploader's organization", async () => {
    engineAnswers(report());
    const { runner, audit } = setup(row());
    await runner.tick();
    expect(audit.recordBestEffort).toHaveBeenCalledTimes(1);
    expect(audit.recordBestEffort).toHaveBeenCalledWith({
      action: 'upload.completed',
      targetType: 'cad_upload',
      targetId: 'aaaaaa-1',
      organizationId: 'org',
      actor: { kind: 'system' },
      meta: { fileName: 'gear.step', parts: 1, items: 1, durationMs: expect.any(Number) },
    });
  });

  it('records a final failure with its code, but not a failure that will be retried', async () => {
    engineFails(400, 'no good');
    const failed = setup(row());
    await failed.runner.tick();
    expect(failed.audit.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'upload.failed',
        outcome: 'error',
        organizationId: 'org',
        actor: { kind: 'system' },
        meta: { fileName: 'gear.step', errorCode: 'engine_rejected' },
      }),
    );

    engineFails(undefined);
    const retried = setup(row({ attempts: 1 }));
    await retried.runner.tick();
    expect(retried.audit.recordBestEffort).not.toHaveBeenCalled();
  });

  it('records the attempt duration with a closed outcome: ok when done, retry when requeued, error when final', async () => {
    const record = jest.spyOn(telemetryMetrics, 'recordCadUploadDuration');
    engineAnswers(report());
    await setup(row()).runner.tick();
    engineFails(undefined);
    await setup(row({ attempts: 1 })).runner.tick();
    engineFails(400, 'no good');
    await setup(row()).runner.tick();
    expect(
      record.mock.calls.map(([seconds, outcome]) => [typeof seconds, outcome]),
    ).toEqual([
      ['number', 'ok'],
      ['number', 'retry'],
      ['number', 'error'],
    ]);
  });

  it('a metrics failure never changes the result of an upload', async () => {
    jest.spyOn(telemetryMetrics, 'recordCadUploadDuration').mockImplementation(() => {
      throw new Error('exporter down');
    });
    engineAnswers(report());
    const { runner, updates } = setup(row());
    await runner.tick();
    expect(last(updates)).toMatchObject({ status: 'done' });
  });

  it('removes the stored original once the upload is done, and records that it is gone', async () => {
    engineAnswers(report());
    const { runner, updates, removed } = setup(row());
    await runner.tick();
    expect(removed).toEqual([['cad-uploads/org/h.step']]);
    expect(updates.some((u) => typeof u.source_deleted_at === 'string')).toBe(true);
  });

  it('keeps the original of a failed upload, so a re-upload can retry without sending the bytes again', async () => {
    engineFails(400, 'no good');
    const { runner, removed } = setup(row());
    await runner.tick();
    expect(removed).toEqual([]);
  });

  it('refuses to process an upload whose original was already removed, and says to upload it again', async () => {
    engineAnswers(report());
    const { runner, updates } = setup(row({ source_deleted_at: '2026-10-01T00:00:00Z' }));
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'source_expired',
      error_detail: expect.stringContaining('Upload the file again'),
    });
  });

  it('once an hour removes the originals of uploads that failed and were never retried', async () => {
    const { runner, removed, updates } = setup(null, [
      { id: 'old-1', storage_path: 'cad-uploads/org/old.zip' },
    ]);
    await runner.tick();
    expect(removed).toEqual([['cad-uploads/org/old.zip']]);
    expect(updates).toContainEqual({ source_deleted_at: expect.any(String) });
    await runner.tick();
    expect(removed).toHaveLength(1);
  });

  it('keeps a stored original that another upload row still holds', async () => {
    const made = setup(null, [{ id: 'old-1', storage_path: 'cad-uploads/org/old.zip' }]);
    made.sharing.rows.push({ id: 'other' });
    await made.runner.tick();
    expect(made.removed).toEqual([]);
  });

  it('stores a part that appears under several parents once, and points every node at that one file', async () => {
    const twice = asmReport();
    const sub = (n: string) => ({
      definition: `0:${n}`,
      name: `Sub${n}`,
      kind: 'assembly' as const,
      quantity: 1,
      file: 'gear.step',
      children: [
        {
          definition: '0:9',
          name: 'Bolt',
          kind: 'part' as const,
          quantity: 4,
          file: 'gear.step',
          children: [],
        },
      ],
    });
    twice.assembly = [
      {
        definition: '0:1',
        name: 'Top',
        kind: 'assembly',
        quantity: 1,
        file: 'gear.step',
        children: [sub('2'), sub('3')],
      },
    ];
    engineAnswers(twice, zip([{ name: '0_9.step', data: 'ISO-10303-21; bolt' }]));
    const { runner, bomItems, files } = setup(row());
    await runner.tick();
    expect(files.uploadFile).toHaveBeenCalledTimes(1);
    expect(
      (bomItems.setFile3dPathForUpload.mock.calls as unknown as [string, string][]).map(
        ([, path]) => path,
      ),
    ).toEqual(['bom/path.step', 'bom/path.step']);
  });

  it('starts at once when woken, and a wake that arrives during a run is not lost', async () => {
    engineAnswers(report());
    const { runner, rpcCalls } = setup(row());
    runner.wake();
    runner.wake();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rpcCalls()).toBeGreaterThanOrEqual(3);
  });

  it('does not retry an upload the engine refused, and says why', async () => {
    engineFails(400, 'gear.step: only STEP files are supported');
    const { runner, updates } = setup(row());
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'engine_rejected',
      error_detail: expect.stringContaining('only STEP'),
    });
  });

  it('retries an engine answer that means this runner is misconfigured (403, 404), instead of failing the upload for good', async () => {
    for (const status of [403, 404]) {
      engineFails(status);
      const { runner, updates } = setup(row({ attempts: 1 }));
      await runner.tick();
      expect(last(updates)).toMatchObject({ status: 'queued' });
    }
  });

  it('retries when the engine is busy or down, until the attempts run out', async () => {
    engineFails(429);
    const first = setup(row({ attempts: 1 }));
    await first.runner.tick();
    expect(last(first.updates)).toMatchObject({ status: 'queued' });

    engineFails(undefined);
    const exhausted = setup(row({ attempts: 3 }));
    await exhausted.runner.tick();
    expect(last(exhausted.updates)).toMatchObject({
      status: 'failed',
      error_code: 'processing_failed',
    });
  });

  it('fails an engine answer that breaks the contract without retrying it', async () => {
    engineAnswers({ schema_version: 2 });
    const { runner, updates } = setup(row());
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'invalid_engine_result',
    });
  });

  it('fails an unreadable zip at once with the archive code', async () => {
    const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'archive_unreadable',
    });
  });

  it('says why each file it did not read was left out: a native CAD file is named as such, with what to do', async () => {
    engineAnswers(report());
    const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
    (runner as any).objects.get = async () =>
      zip([
        { name: 'a/gear.step', data: STEP },
        { name: 'a/Cover.SLDPRT', data: 'x' },
        { name: 'a/quote.xlsx', data: 'x' },
      ]);
    await runner.tick();
    expect((last(updates) as { result: { skipped: unknown } }).result.skipped).toEqual([
      {
        path: 'a/Cover.SLDPRT',
        reason:
          'a native CAD file (.sldprt), not read: export it as STEP (AP242) and upload that',
      },
      { path: 'a/quote.xlsx', reason: 'not a STEP file' },
    ]);
  });

  it('reads the STEP files of a pack that also holds a drawing far larger than one file may be: the drawing is not unpacked', async () => {
    engineAnswers(report());
    const { runner, updates, drawingRows } = setup(row({ file_name: 'RFQ.zip' }));
    (runner as any).objects.get = async () =>
      zip([
        { name: 'Frames/backframe.dxf', data: 'x', statedSize: 70 * 1024 * 1024 },
        { name: 'Frames/gear.step', data: STEP },
        { name: 'Frames/BACKFRAME.pdf', data: 'x' },
      ]);
    await runner.tick();
    expect(last(updates)).toMatchObject({ status: 'done' });
    expect((last(updates) as { result: { skipped: unknown } }).result.skipped).toEqual([
      { path: 'Frames/backframe.dxf', reason: 'not a STEP file' },
    ]);
    expect(drawingRows.map((r) => [r.path, r.paired_by, r.bom_item_id])).toEqual([
      ['Frames/BACKFRAME.pdf', 'only_model', 'item-1'],
    ]);
  });

  it('leaves out, by name, a STEP file that expands past what one file may be, and reads the rest of the pack', async () => {
    engineAnswers(report());
    const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
    (runner as any).objects.get = async () =>
      zip([
        { name: 'a/gear.step', data: STEP },
        { name: 'a/whole machine.step', data: 'x', statedSize: 60 * 1024 * 1024 },
      ]);
    await runner.tick();
    expect(last(updates)).toMatchObject({ status: 'done' });
    expect((last(updates) as { result: { skipped: unknown } }).result.skipped).toEqual([
      {
        path: 'a/whole machine.step',
        reason:
          'expands to more than 50 MB, the most one file of a pack may be: not read',
      },
    ]);
  });

  it('fails a pack whose only STEP files are too large with their name, not with "no STEP files"', async () => {
    const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
    (runner as any).objects.get = async () =>
      zip([
        { name: 'a/one.step', data: 'x', statedSize: 60 * 1024 * 1024 },
        { name: 'a/two.stp', data: 'x', statedSize: 70 * 1024 * 1024 },
        { name: 'a/notes.pdf', data: 'x' },
      ]);
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'archive_entry_too_large',
      error_detail: 'a/one.step expands to more than 50 MB, and so does 1 more file.',
    });
  });

  describe('Parasolid files (.x_t, .x_b): converted to STEP by the engine, then read like any STEP file', () => {
    const converted = {
      path: 'a/gear.x_t',
      from: 'parasolid',
      writtenBy: 'SOLIDWORKS 2021-2021301',
      faces: 25,
      maxToleranceMm: 0.0001,
      sourceToleranceMm: 0,
      filletsApproximated: 2,
    };

    it('converts a Parasolid file uploaded on its own, analyses the STEP made from it, and records what it was made from', async () => {
      const calls = engineConverts(report());
      const { runner, updates, files } = setup(
        row({ file_name: 'gear.x_t', storage_path: 'cad-uploads/org/h.x_t' }),
      );
      await runner.tick();
      expect(calls.map((c) => [c.route, c.names])).toEqual([
        ['/convert/parasolid-to-step', ['gear.x_t']],
        ['/analyze/assembly', ['0000_gear.step']],
      ]);
      expect(last(updates)).toMatchObject({
        status: 'done',
        result: { skipped: [], converted: [{ ...converted, path: 'gear.x_t' }] },
      });
      const [stored] = (
        files.uploadFile.mock.calls as unknown as [
          { originalname: string; buffer: Buffer },
        ][]
      )[0]!;
      expect(stored.originalname).toMatch(/\.step$/);
      expect(stored.buffer.toString()).toBe('ISO-10303-21; made from gear.x_t');
    });

    it('converts the Parasolid files of a pack beside its other files', async () => {
      const calls = engineConverts(report());
      const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.x_t', data: 'parasolid' },
          { name: 'a/quote.xlsx', data: 'x' },
        ]);
      await runner.tick();
      expect(calls.map((c) => c.route)).toEqual([
        '/convert/parasolid-to-step',
        '/analyze/assembly',
      ]);
      expect(last(updates)).toMatchObject({
        status: 'done',
        result: {
          skipped: [{ path: 'a/quote.xlsx', reason: 'not a STEP file' }],
          converted: [converted],
        },
      });
    });

    it("leaves out, with the engine's own reason, a Parasolid file it did not convert, and reads the rest of the pack", async () => {
      engineConverts(report(), {
        refuses: {
          'Cover.x_t':
            'The body did not close into one valid solid: 44 of 70 faces, 7 open boundaries, not valid.',
        },
      });
      const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.step', data: STEP },
          { name: 'a/Cover.x_t', data: 'parasolid' },
        ]);
      await runner.tick();
      const result = (
        last(updates) as {
          status: string;
          result: { skipped: unknown; converted?: unknown };
        }
      ).result;
      expect(last(updates)).toMatchObject({ status: 'done' });
      expect(result.skipped).toEqual([
        {
          path: 'a/Cover.x_t',
          reason:
            'a Parasolid file that could not be converted: The body did not close into one valid solid: 44 of 70 faces, 7 open boundaries, not valid.',
        },
      ]);
      expect(result.converted).toBeUndefined();
    });

    it("fails a pack whose only parts are Parasolid files that were not converted, with the first one's reason", async () => {
      engineConverts(report(), {
        refuses: {
          'one.x_t': 'The file is an assembly of placed parts, which is not read yet.',
          'two.x_b': 'no',
        },
      });
      const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/one.x_t', data: 'p' },
          { name: 'a/two.x_b', data: 'p' },
          { name: 'a/notes.pdf', data: 'x' },
        ]);
      await runner.tick();
      expect(last(updates)).toMatchObject({
        status: 'failed',
        error_code: 'parasolid_not_converted',
        error_detail:
          'a/one.x_t could not be converted from Parasolid: The file is an assembly of placed parts, which is not read yet. (1 more Parasolid file was not converted either.)',
      });
    });

    it("fails a lone Parasolid file the engine did not convert with the engine's reason, at once", async () => {
      engineConverts(report(), {
        refuses: {
          'gear.x_t':
            'The file holds a sheet body: only solid bodies are read, as a cost needs a volume.',
        },
      });
      const { runner, updates } = setup(row({ file_name: 'gear.x_t' }));
      await runner.tick();
      expect(last(updates)).toMatchObject({
        status: 'failed',
        error_code: 'parasolid_not_converted',
        error_detail:
          'gear.x_t could not be converted from Parasolid: The file holds a sheet body: only solid bodies are read, as a cost needs a volume.',
      });
    });

    it('with an engine that has no reader, a Parasolid file is what it was before: named as a native file in a pack, refused on its own', async () => {
      engineConverts(report(), { reader: false });
      const pack = setup(row({ file_name: 'pack.zip' }));
      (pack.runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.step', data: STEP },
          { name: 'a/Cover.x_t', data: 'p' },
        ]);
      await pack.runner.tick();
      expect(
        (last(pack.updates) as { result: { skipped: unknown } }).result.skipped,
      ).toEqual([
        {
          path: 'a/Cover.x_t',
          reason:
            'a native CAD file (.x_t), not read: export it as STEP (AP242) and upload that',
        },
      ]);
      const alone = setup(row({ file_name: 'gear.x_t' }));
      await alone.runner.tick();
      expect(last(alone.updates)).toMatchObject({
        status: 'failed',
        error_code: 'parasolid_no_reader',
      });
    });

    it('a Parasolid file beside a STEP file of the same name keeps its own name, so neither stands for the other', async () => {
      const calls = engineConverts({
        ...report(),
        inputs: [{ file: 'gear.step', status: 'ok', inside: null }],
      });
      const { runner } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.step', data: STEP },
          { name: 'a/gear.x_t', data: 'p' },
        ]);
      await runner.tick();
      expect(calls.find((c) => c.route === '/analyze/assembly')!.names).toEqual([
        '0000_gear.step',
        '0001_gear.x_t.step',
      ]);
    });

    it('retries, not fails, when the engine is down while converting', async () => {
      jest.spyOn(cadEngineHttp, 'post').mockRejectedValue(engineError(503));
      const { runner, updates } = setup(row({ file_name: 'gear.x_t' }));
      await runner.tick();
      expect(last(updates)).toMatchObject({ status: 'queued' });
    });
  });

  describe('STL meshes (.stl): rebuilt as solids and converted to STEP by the engine, then read like any STEP file', () => {
    const converted = {
      path: 'a/gear.stl',
      from: 'stl',
      writtenBy: '',
      faces: 43,
      maxToleranceMm: 0.0182,
      sourceToleranceMm: null,
      filletsApproximated: 0,
      mesh: {
        triangles: 1760,
        unit: 'mm',
        exactFaces: 41,
        freeFormFaces: 2,
        piecesLeftFlat: 12,
        volumeMm3: 15209.03,
        meshVolumeMm3: 15208.89,
      },
    };

    it('converts an STL file uploaded on its own, analyses the STEP made from it, and records what it was made from', async () => {
      const calls = engineConverts(report());
      const { runner, updates, files } = setup(
        row({ file_name: 'gear.stl', storage_path: 'cad-uploads/org/h.stl' }),
      );
      await runner.tick();
      expect(calls.map((c) => [c.route, c.names])).toEqual([
        ['/convert/mesh-to-step', ['gear.stl']],
        ['/analyze/assembly', ['0000_gear.step']],
      ]);
      expect(last(updates)).toMatchObject({
        status: 'done',
        result: { skipped: [], converted: [{ ...converted, path: 'gear.stl' }] },
      });
      const [stored] = (
        files.uploadFile.mock.calls as unknown as [
          { originalname: string; buffer: Buffer },
        ][]
      )[0]!;
      expect(stored.originalname).toMatch(/\.step$/);
      expect(stored.buffer.toString()).toBe('ISO-10303-21; made from gear.stl');
    });

    it('converts the STL files of a pack beside its other files', async () => {
      const calls = engineConverts(report());
      const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.stl', data: 'solid mesh' },
          { name: 'a/quote.xlsx', data: 'x' },
        ]);
      await runner.tick();
      expect(calls.map((c) => c.route)).toEqual([
        '/convert/mesh-to-step',
        '/analyze/assembly',
      ]);
      expect(last(updates)).toMatchObject({
        status: 'done',
        result: {
          skipped: [{ path: 'a/quote.xlsx', reason: 'not a STEP file' }],
          converted: [converted],
        },
      });
    });

    it('leaves out the mesh of a part whose STEP or Parasolid file is in the pack: it is the same part again, less exactly', async () => {
      const calls = engineConverts(report());
      const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/step/gear.step', data: STEP },
          { name: 'a/stl/Gear.STL', data: 'solid mesh' },
          { name: 'a/Cover.x_t', data: 'p' },
          { name: 'a/cover.stl', data: 'solid mesh' },
        ]);
      await runner.tick();
      expect(calls.map((c) => c.route)).toEqual([
        '/convert/parasolid-to-step',
        '/analyze/assembly',
      ]);
      expect((last(updates) as { result: { skipped: unknown } }).result.skipped).toEqual([
        {
          path: 'a/stl/Gear.STL',
          reason:
            'the STL mesh of a part whose model is in the pack (a/step/gear.step): the model is read',
        },
        {
          path: 'a/cover.stl',
          reason:
            'the STL mesh of a part whose model is in the pack (a/Cover.x_t): the model is read',
        },
      ]);
    });

    it("leaves out, with the engine's own reason, a mesh it did not convert, and reads the rest of the pack", async () => {
      const open =
        'The mesh is not a closed skin (4 edges with a triangle on one side only), so it has no volume to cost a part from. Export the part again as a solid (watertight) STL, or as STEP.';
      engineConverts(report(), { refuses: { 'scan.stl': open } });
      const { runner, updates } = setup(row({ file_name: 'pack.zip' }));
      (runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.step', data: STEP },
          { name: 'a/scan.stl', data: 'solid mesh' },
        ]);
      await runner.tick();
      expect(last(updates)).toMatchObject({ status: 'done' });
      expect((last(updates) as { result: { skipped: unknown } }).result.skipped).toEqual([
        {
          path: 'a/scan.stl',
          reason: `an STL mesh that could not be converted: ${open}`,
        },
      ]);
    });

    it("fails a lone mesh the engine did not convert with the engine's reason, and a pack of nothing but such meshes with the first one's", async () => {
      engineConverts(report(), {
        refuses: { 'scan.stl': 'The mesh is a free-form shape.', 'two.stl': 'no' },
      });
      const alone = setup(row({ file_name: 'scan.stl' }));
      await alone.runner.tick();
      expect(last(alone.updates)).toMatchObject({
        status: 'failed',
        error_code: 'stl_not_converted',
        error_detail:
          'scan.stl could not be converted from STL: The mesh is a free-form shape.',
      });
      const pack = setup(row({ file_name: 'pack.zip' }));
      (pack.runner as any).objects.get = async () =>
        zip([
          { name: 'a/scan.stl', data: 'm' },
          { name: 'a/two.stl', data: 'm' },
        ]);
      await pack.runner.tick();
      expect(last(pack.updates)).toMatchObject({
        status: 'failed',
        error_code: 'stl_not_converted',
        error_detail:
          'a/scan.stl could not be converted from STL: The mesh is a free-form shape. (1 more STL mesh was not converted either.)',
      });
    });

    it("with an engine that does not read meshes yet, says so: in a pack by name, on its own as the upload's failure", async () => {
      engineConverts(report(), { reader: false });
      const pack = setup(row({ file_name: 'pack.zip' }));
      (pack.runner as any).objects.get = async () =>
        zip([
          { name: 'a/gear.step', data: STEP },
          { name: 'a/lid.stl', data: 'm' },
        ]);
      await pack.runner.tick();
      expect(
        (last(pack.updates) as { result: { skipped: unknown } }).result.skipped,
      ).toEqual([
        {
          path: 'a/lid.stl',
          reason:
            'an STL mesh, which this installation does not read yet: export the part as STEP (AP242) and upload that',
        },
      ]);
      const alone = setup(row({ file_name: 'gear.stl' }));
      await alone.runner.tick();
      expect(last(alone.updates)).toMatchObject({
        status: 'failed',
        error_code: 'stl_no_reader',
        error_detail:
          "gear.stl is an STL mesh, and this installation's CAD engine cannot read one yet. Export the part as STEP (AP242) and upload that.",
      });
    });
  });

  it('says what a zip with no STEP file does hold, including an archive inside it that is not unpacked', async () => {
    const original = Buffer.from('x');
    const { runner, updates, partsRead } = setup(
      row({ file_name: 'pack.zip' }),
      [],
      [],
      [],
      [inBom('p1', 'Gear')],
    );
    (runner as any).objects.get = async () =>
      zip([
        { name: 'Notes/P01.txt', data: original },
        { name: 'Notes/P02.txt', data: original },
        { name: 'Parts/inner.zip', data: original },
      ]);
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'no_step_files',
      error_detail:
        'The archive holds no STEP files. It holds 2 .txt, 1 .zip. An archive inside a zip is not unpacked: unpack inner.zip and zip the STEP files it holds.',
    });
    expect(partsRead.times).toBe(0);
  });

  it('reports a result with no readable part as failed', async () => {
    engineAnswers({
      ...report(),
      status: 'partial',
      assembly: [],
      inputs: [{ file: 'gear.step', status: 'unreadable', inside: null }],
    });
    const { runner, updates } = setup(row());
    await runner.tick();
    expect(last(updates)).toMatchObject({ status: 'failed', error_code: 'no_solids' });
  });
});

describe('CadUploadRunner with CAD_CORE=rust (the Rust core analysed the upload; this only creates the BOM items)', () => {
  const analysed = (over: Partial<CadUploadRow> = {}) =>
    row({
      status: 'materializing',
      result: {
        report: asmReport(),
        skipped: [{ path: 'notes.txt', reason: 'not a STEP file' }],
      },
      materialize_attempts: 1,
      ...over,
    });

  beforeEach(() => {
    process.env.CAD_CORE = 'rust';
  });
  afterEach(() => {
    delete process.env.CAD_CORE;
  });

  it('claims analysed uploads, never calls the engine, builds the tree from the stored report and the stored part files', async () => {
    const post = jest.spyOn(cadEngineHttp, 'post');
    const { runner, updates, bomItems, files, rpcNames, downloads, removed } =
      setup(analysed());
    await runner.tick();
    expect(rpcNames[0]).toBe('claim_next_analysed_upload');
    expect(post).not.toHaveBeenCalled();
    const dtos = (
      bomItems.createForUpload.mock.calls as unknown as [Record<string, unknown>][]
    ).map(([d]) => d);
    expect(dtos.map((d) => [d.name, d.parentItemId, d.quantity])).toEqual([
      ['Top', undefined, 1],
      ['Box', 'item-1', 2],
      ['Cyl', 'item-1', 1],
    ]);
    expect(downloads.filter((p) => p.includes('/parts/'))).toEqual([
      'cad-uploads/org/aaaaaa-1/parts/0_2.step',
      'cad-uploads/org/aaaaaa-1/parts/0_3.step',
    ]);
    expect(files.uploadFile).toHaveBeenCalledTimes(2);
    expect(bomItems.setFile3dPathForUpload).toHaveBeenCalledTimes(2);
    expect(last(updates)).toMatchObject({ status: 'done' });
    expect(removed[0]).toEqual([
      'cad-uploads/org/aaaaaa-1/parts/0_2.step',
      'cad-uploads/org/aaaaaa-1/parts/0_3.step',
    ]);
    expect(removed[1]).toEqual(['cad-uploads/org/h.step']);
  });

  it("attaches a single-part upload's stored file to its item", async () => {
    const { runner, bomItems, files } = setup(
      analysed({ result: { report: report(), skipped: [] } }),
    );
    await runner.tick();
    expect(bomItems.createForUpload).toHaveBeenCalledTimes(1);
    const [file] = (
      files.uploadFile.mock.calls as unknown as [
        { originalname: string; buffer: Buffer },
      ][]
    )[0]!;
    expect([file.originalname, file.buffer.toString()]).toEqual([
      'gear.step',
      STEP.toString(),
    ]);
  });

  it('fails for good when the stored result is outside the contract (a core bug, not a bad upload)', async () => {
    const { runner, updates, bomItems } = setup(
      analysed({ result: { report: { hello: 1 } } }),
    );
    await runner.tick();
    expect(bomItems.createForUpload).not.toHaveBeenCalled();
    expect(last(updates)).toMatchObject({
      status: 'failed',
      error_code: 'invalid_engine_result',
    });
  });

  it('puts a failed attempt back to analysed (not queued: the analysis is not repeated) until the attempts are used', async () => {
    const failing = () => {
      const made = setup(analysed({ materialize_attempts: 1 }));
      made.bomItems.createForUpload.mockRejectedValue(new Error('database down'));
      return made;
    };
    const first = failing();
    await first.runner.tick();
    expect(last(first.updates)).toMatchObject({ status: 'analysed' });

    const exhausted = setup(analysed({ materialize_attempts: 3 }));
    exhausted.bomItems.createForUpload.mockRejectedValue(new Error('database down'));
    await exhausted.runner.tick();
    expect(last(exhausted.updates)).toMatchObject({
      status: 'failed',
      error_code: 'processing_failed',
    });
  });
});

describe("CadUploadRunner exporting an assembly's parts", () => {
  const many = (count: number): AssemblyReport => ({
    ...report(),
    assembly: [
      {
        definition: '0:1',
        name: 'Front',
        kind: 'assembly',
        quantity: 1,
        file: 'gear.step',
        children: Array.from({ length: count }, (_, i) => ({
          definition: `0:${i + 2}`,
          name: `Insert ${i + 2}`,
          kind: 'part' as const,
          quantity: 1,
          file: 'gear.step',
          children: [],
        })),
      },
    ],
  });
  const asked = (call: unknown[]): string[] =>
    JSON.parse(
      (call[1] as { _streams: unknown[] })._streams
        .map(String)
        .join('')
        .match(/\[".*?\]/)![0],
    ) as string[];
  function engine(data: AssemblyReport, big: string[] = []) {
    const post = jest.spyOn(cadEngineHttp, 'post').mockImplementation((async (
      url: string,
      form: unknown,
    ) => {
      if (!url.endsWith('/assembly/parts')) return { data: asArrived(data) };
      const parts = asked([url, form]);
      return {
        data: zip(
          parts.map((d) => ({
            name: `${d.replace(/:/g, '_')}.step`,
            data: big.includes(d) ? 'BIG' : `ISO-10303-21; ${d}`,
          })),
        ),
      };
    }) as never);
    const real = heavyWork.expandArchiveInWorker;
    jest
      .spyOn(heavyWork, 'expandArchiveInWorker')
      .mockImplementation(async (name, bytes, limits) => {
        const archive = await real(name, bytes, limits);
        return archive.ok && archive.entries.some((e) => e.bytes.toString() === 'BIG')
          ? {
              ok: false,
              code: 'archive_entry_too_large',
              message: '0_3.step expands to more than 50 MB.',
            }
          : archive;
      });
    return post;
  }
  const exports = (post: jest.SpyInstance) =>
    post.mock.calls.filter(([url]) => String(url).endsWith('/assembly/parts')).map(asked);

  it("exports a large assembly's parts in batches, each expanded on its own", async () => {
    const post = engine(many(10));
    const { runner, updates, files } = setup(row());
    await runner.tick();
    expect(exports(post).map((batch) => batch.length)).toEqual([8, 2]);
    expect(files.uploadFile).toHaveBeenCalledTimes(10);
    expect(last(updates)).toMatchObject({ status: 'done' });
    expect(
      (last(updates) as { result: Record<string, unknown> }).result,
    ).not.toHaveProperty('withoutModel');
  });

  it('creates a part whose own file is too large to keep without a model, names it, and imports the rest', async () => {
    const post = engine(many(3), ['0:3']);
    const { runner, updates, bomItems, files } = setup(row());
    await runner.tick();
    expect(exports(post)).toEqual([['0:2', '0:3', '0:4'], ['0:2'], ['0:3'], ['0:4']]);
    expect(
      (bomItems.createForUpload.mock.calls as unknown as [Record<string, unknown>][]).map(
        ([d]) => d.name,
      ),
    ).toEqual(['Front', 'Insert 2', 'Insert 3', 'Insert 4']);
    expect(
      (files.uploadFile.mock.calls as unknown as [{ originalname: string }][]).map(
        ([f]) => f.originalname,
      ),
    ).toEqual(['Insert_2.step', 'Insert_4.step']);
    expect(last(updates)).toMatchObject({
      status: 'done',
      result: {
        withoutModel: [
          {
            definition: '0:3',
            name: 'Insert 3',
            reason:
              'Its own 3D model is too large to keep (over 50 MB), so Insert 3 was created without one.',
          },
        ],
      },
    });
  });

  it('holds it the same way: the part without a model is not stored, and the approval creates it without one', async () => {
    engine(many(2), ['0:3']);
    const held = setup(row({ held: true, bom_id: null, project_id: null }));
    await held.runner.tick();
    expect([...held.stored.keys()]).toEqual(['cad-uploads/org/aaaaaa-1/parts/0_2.step']);
    const saved = last(held.updates) as {
      status: string;
      result: Record<string, unknown>;
    };
    expect(saved).toMatchObject({
      status: 'analysed',
      result: { withoutModel: [{ definition: '0:3', name: 'Insert 3' }] },
    });
  });

  it('fails the attempt as before when the engine answers something else it cannot read', async () => {
    jest.spyOn(cadEngineHttp, 'post').mockImplementation((async (url: string) => ({
      data: url.endsWith('/assembly/parts')
        ? Buffer.from('not a zip')
        : asArrived(asmReport()),
    })) as never);
    const { runner, updates, bomItems } = setup(row());
    await runner.tick();
    expect(bomItems.createForUpload).not.toHaveBeenCalled();
    expect(last(updates)).not.toMatchObject({ status: 'done' });
  });
});

describe('CadUploadRunner with a held upload (migration 1170: read before it is put in a BOM)', () => {
  it('reads it, stores one STEP file per distinct part where the materializer reads them, and holds it at analysed with nothing created', async () => {
    engineAnswers(asmReport(), partsZip());
    const { runner, updates, bomItems, files, stored } = setup(
      row({ held: true, bom_id: null, project_id: null }),
    );
    await runner.tick();
    expect(bomItems.createForUpload).not.toHaveBeenCalled();
    expect(files.uploadFile).not.toHaveBeenCalled();
    expect([...stored.keys()].sort()).toEqual([
      'cad-uploads/org/aaaaaa-1/parts/0_2.step',
      'cad-uploads/org/aaaaaa-1/parts/0_3.step',
    ]);
    expect(stored.get('cad-uploads/org/aaaaaa-1/parts/0_2.step')).toBe(
      'ISO-10303-21; box',
    );
    expect(last(updates)).toMatchObject({
      status: 'analysed',
      result: { report: { parts: [{ id: '0:1' }] }, skipped: [] },
    });
  });

  it('sweeps a held upload nobody approved: its stored parts, its original and its row', async () => {
    const waiting = row({
      id: 'held-1',
      held: true,
      bom_id: null,
      status: 'analysed',
      storage_path: 'cad-uploads/org/h.zip',
      result: { report: asmReport(), skipped: [] },
    });
    const { runner, removed, deleted } = setup(null, [], [waiting]);
    await runner.tick();
    expect(removed).toEqual([
      ['cad-uploads/org/held-1/parts/0_2.step', 'cad-uploads/org/held-1/parts/0_3.step'],
      ['cad-uploads/org/h.zip'],
    ]);
    expect(deleted).toEqual(['held-1']);
  });

  it('also materializes without the Rust core, so an approved held upload gets its items', async () => {
    const { runner, rpcNames } = setup(null);
    await runner.tick();
    expect(rpcNames).toEqual(['claim_next_cad_upload', 'claim_next_analysed_upload']);
  });
});

describe('CadUploadRunner: which item is which part', () => {
  it('records each created item with the part it is, so a plan made per part finds its item', async () => {
    engineAnswers(asmReport(), partsZip());
    const { runner, updates } = setup(row());
    await runner.tick();
    expect(last(updates)).toMatchObject({
      status: 'done',
      result: {
        items: [
          { id: 'item-1', definition: null },
          { id: 'item-2', definition: '0:2' },
          { id: 'item-3', definition: '0:3' },
        ],
      },
    });
  });
});

describe('CadUploadRunner: the drawings a pack holds beside its models (migration 1176)', () => {
  const PDF = '%PDF-1.7 the gear drawing';
  const WORK = `cad-uploads/org/aaaaaa-1/drawings/${createHash('sha256').update(PDF).digest('hex')}.pdf`;
  const pack = (...more: TestEntry[]) =>
    zip([
      { name: 'Pack/gear.step', data: STEP },
      { name: 'Pack/gear.pdf', data: PDF, deflate: true },
      ...more,
    ]);
  const packed = (over: Partial<CadUploadRow> = {}) =>
    row({ file_name: 'pack.zip', storage_path: 'cad-uploads/org/h.zip', ...over });
  const holding = (
    made: ReturnType<typeof setup>,
    bytes: Buffer | null,
    kept: Partial<Record<string, string>> = {},
  ) => {
    made.objects.get = (_bucket: string, path: string) => {
      if (!path.endsWith('.zip'))
        return Promise.resolve(Buffer.from(kept[path] ?? made.stored.get(path) ?? STEP));
      return bytes
        ? Promise.resolve(bytes)
        : Promise.reject(new Error('the pack is not read a second time'));
    };
  };
  const drawingsStored = (made: ReturnType<typeof setup>) =>
    (
      made.files.uploadFile.mock.calls as unknown as [
        { originalname: string; mimetype: string; buffer: Buffer },
        string,
        string,
        string,
        string,
      ][]
    )
      .filter((call) => call[1] === '2d')
      .map(([file, , , , itemId]) => [
        file.originalname,
        file.mimetype,
        file.buffer.toString(),
        itemId,
      ]);
  const rows = (made: ReturnType<typeof setup>) =>
    made.drawingRows.map((r) => [
      r.path,
      r.paired_by,
      r.paired_name,
      r.storage_path,
      r.bom_item_id,
      r.reason,
    ]);
  const inPack = (data: AssemblyReport): AssemblyReport =>
    JSON.parse(
      JSON.stringify(data).replace(/gear\.step/g, 'Pack/gear.step'),
    ) as AssemblyReport;

  afterEach(() => {
    delete process.env.CAD_CORE;
  });

  it("attaches the drawing of a part's name as its 2D file and records what became of every drawing", async () => {
    engineAnswers(report());
    const made = setup(packed());
    holding(
      made,
      pack(
        { name: 'Pack/notes.txt', data: 'hello' },
        { name: 'Pack/scan 7.pdf', data: 'x' },
        { name: 'Pack/locked.pdf', data: 'x', encrypted: true },
      ),
    );
    await made.runner.tick();

    expect(drawingsStored(made)).toEqual([
      ['gear.pdf', 'application/pdf', PDF, 'item-1'],
    ]);
    expect(made.bomItems.setFile2dPathForUpload.mock.calls).toEqual([
      ['item-1', 'bom/item-1/2d/gear.pdf'],
    ]);
    expect(rows(made)).toEqual([
      ['Pack/gear.pdf', 'same_name', 'gear', 'bom/item-1/2d/gear.pdf', 'item-1', null],
      [
        'Pack/scan 7.pdf',
        null,
        null,
        null,
        null,
        'gear.pdf is the drawing kept with gear: a part keeps one drawing',
      ],
      ['Pack/locked.pdf', null, null, null, null, 'it is encrypted, so it was not read'],
    ]);
    expect(made.drawingRows[0]).toMatchObject({
      upload_id: 'aaaaaa-1',
      organization_id: 'org',
      sha256: createHash('sha256').update(PDF).digest('hex'),
      size_bytes: PDF.length,
      paired_file: 'Pack/gear.step',
      paired_definition: '0:1',
    });
    expect(last(made.updates)).toMatchObject({ status: 'done' });
    expect(
      (last(made.updates) as { result: { skipped: unknown } }).result.skipped,
    ).toEqual([{ path: 'Pack/notes.txt', reason: 'not a STEP file' }]);
  });

  it("gives an assembly file's drawing to its assembly, and a part's drawing to every line the part is on, stored once", async () => {
    const twice: AssemblyReport = {
      ...report(),
      assembly: [
        {
          definition: '0:1',
          name: 'Top',
          kind: 'assembly',
          quantity: 1,
          file: 'gear.step',
          children: [
            {
              definition: '0:2',
              name: 'Box',
              kind: 'part',
              quantity: 1,
              file: 'gear.step',
              children: [],
            },
            {
              definition: '0:9',
              name: 'Sub',
              kind: 'assembly',
              quantity: 1,
              file: 'gear.step',
              children: [
                {
                  definition: '0:2',
                  name: 'Box',
                  kind: 'part',
                  quantity: 2,
                  file: 'gear.step',
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    };
    engineAnswers(twice, partsZip());
    const made = setup(packed());
    holding(made, pack({ name: 'Pack/drawings/Box drawing rev B.png', data: 'png' }));
    await made.runner.tick();

    expect(drawingsStored(made)).toEqual([
      ['gear.pdf', 'application/pdf', PDF, 'item-1'],
      ['Box drawing rev B.png', 'image/png', 'png', 'item-2'],
    ]);
    expect(made.bomItems.setFile2dPathForUpload.mock.calls).toEqual([
      ['item-1', 'bom/item-1/2d/gear.pdf'],
      ['item-2', 'bom/item-2/2d/Box drawing rev B.png'],
      ['item-4', 'bom/item-2/2d/Box drawing rev B.png'],
    ]);
    expect(rows(made)).toEqual([
      [
        'Pack/drawings/Box drawing rev B.png',
        'name_words',
        'Box',
        'bom/item-2/2d/Box drawing rev B.png',
        'item-2',
        null,
      ],
      ['Pack/gear.pdf', 'same_name', 'Top', 'bom/item-1/2d/gear.pdf', 'item-1', null],
    ]);
  });

  it("keeps a held upload's drawings with it until it is approved, then attaches them from what was kept, without reading the pack again", async () => {
    engineAnswers(report());
    const held = setup(packed({ held: true, bom_id: null, project_id: null }));
    holding(held, pack());
    await held.runner.tick();
    expect(held.files.uploadFile).not.toHaveBeenCalled();
    expect(held.stored.get(WORK)).toBe(PDF);
    expect(rows(held)).toEqual([
      ['Pack/gear.pdf', 'same_name', 'gear', WORK, null, null],
    ]);
    expect(last(held.updates)).toMatchObject({
      status: 'analysed',
      result: { skipped: [] },
    });

    process.env.CAD_CORE = 'rust';
    const approved = setup(
      packed({
        held: true,
        approved_at: 'now',
        status: 'materializing',
        materialize_attempts: 1,
        result: { report: inPack(report()), skipped: [] },
      }),
      [],
      [],
      held.drawingRows,
    );
    holding(approved, null, { [WORK]: PDF });
    await approved.runner.tick();
    expect(last(approved.updates)).toMatchObject({ status: 'done' });
    expect(drawingsStored(approved)).toEqual([
      ['gear.pdf', 'application/pdf', PDF, 'item-1'],
    ]);
    expect(rows(approved)).toEqual([
      ['Pack/gear.pdf', 'same_name', 'gear', 'bom/item-1/2d/gear.pdf', 'item-1', null],
    ]);
    expect(approved.removed).toContainEqual([WORK]);
  });

  it("reads the drawings from the pack itself when the upload's reading recorded none (the Rust core read it)", async () => {
    process.env.CAD_CORE = 'rust';
    const made = setup(
      packed({
        status: 'materializing',
        materialize_attempts: 1,
        result: {
          report: inPack(report()),
          skipped: [
            { path: 'Pack/gear.pdf', reason: 'not a STEP file' },
            { path: 'Pack/notes.txt', reason: 'not a STEP file' },
          ],
        },
      }),
    );
    holding(made, pack({ name: 'Pack/notes.txt', data: 'hello' }));
    await made.runner.tick();
    expect(drawingsStored(made)).toEqual([
      ['gear.pdf', 'application/pdf', PDF, 'item-1'],
    ]);
    expect(rows(made)).toEqual([
      ['Pack/gear.pdf', 'same_name', 'gear', 'bom/item-1/2d/gear.pdf', 'item-1', null],
    ]);
    expect(
      (last(made.updates) as { result: { skipped: unknown } }).result.skipped,
    ).toEqual([{ path: 'Pack/notes.txt', reason: 'not a STEP file' }]);
  });

  it("keeps an assembly file's drawing with the part the file is mostly made of as well, and a part's own drawing before it", async () => {
    const cover = (): AssemblyReport => ({
      ...report(),
      parts: [
        {
          id: '0:2',
          name: 'Box',
          file: 'gear.step',
          quantity_total: 1,
          volume_mm3: 32_500,
          surface_area_mm2: 9000,
          bounding_box: { length: 120, width: 90, height: 30, diagonal: 153 },
        },
        {
          id: '0:3',
          name: 'Cyl',
          file: 'gear.step',
          quantity_total: 12,
          volume_mm3: 60,
          surface_area_mm2: 90,
          bounding_box: { length: 5, width: 4, height: 4, diagonal: 8 },
        },
      ],
      assembly: [
        {
          definition: '0:1',
          name: 'Top',
          kind: 'assembly',
          quantity: 1,
          file: 'gear.step',
          children: [
            {
              definition: '0:2',
              name: 'Box',
              kind: 'part',
              quantity: 1,
              file: 'gear.step',
              children: [],
            },
            {
              definition: '0:3',
              name: 'Cyl',
              kind: 'part',
              quantity: 12,
              file: 'gear.step',
              children: [],
            },
          ],
        },
      ],
    });
    engineAnswers(cover(), partsZip());
    const made = setup(packed());
    holding(made, pack());
    await made.runner.tick();
    expect(drawingsStored(made)).toEqual([
      ['gear.pdf', 'application/pdf', PDF, 'item-1'],
    ]);
    expect(
      made.bomItems.setFile2dPathForUpload.mock.calls.map(([id, path]) => [id, path]),
    ).toEqual([
      ['item-1', 'bom/item-1/2d/gear.pdf'],
      ['item-2', 'bom/item-1/2d/gear.pdf'],
    ]);
    expect(made.drawingRows[0]).toMatchObject({
      paired_by: 'same_name',
      paired_name: 'Top',
      paired_file: 'Pack/gear.step',
      paired_definition: '0:2',
      bom_item_id: 'item-1',
    });

    engineAnswers(cover(), partsZip());
    const own = setup(packed());
    holding(own, pack({ name: 'Pack/Box.png', data: 'png' }));
    await own.runner.tick();
    expect(
      own.bomItems.setFile2dPathForUpload.mock.calls.map(([id, path]) => [id, path]),
    ).toEqual([
      ['item-1', 'bom/item-1/2d/gear.pdf'],
      ['item-2', 'bom/item-2/2d/Box.png'],
    ]);
  });

  it('never fails an import over a drawing: one that cannot be stored is said on its row, one the parser cannot read is still attached', async () => {
    engineAnswers(report());
    const unstored = setup(packed());
    holding(unstored, pack());
    unstored.files.uploadFile.mockImplementation((_file, type) =>
      type === '2d'
        ? Promise.reject(new Error('the store is away'))
        : Promise.resolve({ storagePath: 'bom/path.step' }),
    );
    await unstored.runner.tick();
    expect(last(unstored.updates)).toMatchObject({
      status: 'done',
      result: { items: [{ id: 'item-1' }] },
    });
    expect(unstored.bomItems.setFile2dPathForUpload).not.toHaveBeenCalled();
    expect(rows(unstored)).toEqual([
      [
        'Pack/gear.pdf',
        'same_name',
        'gear',
        null,
        null,
        'its copy could not be kept with the part',
      ],
    ]);
  });

  it('forgets what an earlier reading recorded when the pack is read again, and what a held upload kept when it is swept', async () => {
    const earlier = {
      upload_id: 'aaaaaa-1',
      path: 'Pack/old.pdf',
      paired_by: 'same_name',
      storage_path: 'cad-uploads/org/aaaaaa-1/drawings/old.pdf',
    };
    engineAnswers(report());
    const again = setup(
      packed(),
      [],
      [],
      [earlier, { upload_id: 'another', path: 'x.pdf', reason: 'kept' }],
    );
    holding(again, pack());
    await again.runner.tick();
    expect(again.removed).toContainEqual(['cad-uploads/org/aaaaaa-1/drawings/old.pdf']);
    expect(again.drawingRows.map((r) => [r.upload_id, r.path])).toEqual([
      ['another', 'x.pdf'],
      ['aaaaaa-1', 'Pack/gear.pdf'],
    ]);

    const waiting = row({
      id: 'held-1',
      held: true,
      bom_id: null,
      status: 'analysed',
      file_name: 'pack.zip',
      storage_path: 'cad-uploads/org/h.zip',
      result: { report: report(), skipped: [] },
    });
    const swept = setup(
      null,
      [],
      [waiting],
      [
        {
          upload_id: 'held-1',
          path: 'Pack/gear.pdf',
          paired_by: 'same_name',
          storage_path: 'cad-uploads/org/held-1/drawings/kept.pdf',
        },
      ],
    );
    await swept.runner.tick();
    expect(swept.removed).toContainEqual(['cad-uploads/org/held-1/drawings/kept.pdf']);
    expect(swept.drawingRows).toEqual([]);
    expect(swept.deleted).toEqual(['held-1']);
  });

  it('looks for no drawing in an upload that is one model file', async () => {
    engineAnswers(report());
    const made = setup(row());
    await made.runner.tick();
    expect(last(made.updates)).toMatchObject({ status: 'done' });
    expect(made.drawingRows).toEqual([]);
    expect(made.bomItems.setFile2dPathForUpload).not.toHaveBeenCalled();
  });

  describe("sent on their own, to a BOM that already has the parts (an assembly's models in one zip, its drawings in another)", () => {
    const model = (item: string, name: string) =>
      `user/proj/bom-items/${item}/3d/1764770000000_${name}`;
    const pump = () => [
      inBom('asm', 'Pump', { part_number: 'PUMP-aaaaaa-1' }),
      inBom('p1', 'Impeller', {
        parent_item_id: 'asm',
        part_number: 'IMPELLER-aaaaaa-2',
        file_3d_path: model('p1', 'impeller.step'),
      }),
      inBom('p2', 'Housing, cast', {
        parent_item_id: 'asm',
        part_number: 'PN-77',
        file_3d_path: model('p2', 'volute_housing.step'),
      }),
      inBom('p3', 'Shaft', { parent_item_id: 'asm', part_number: 'SH-9' }),
    ];
    const drawingsZip = (...more: TestEntry[]) =>
      zip([{ name: 'Drawings/Impeller.pdf', data: PDF, deflate: true }, ...more]);
    const sent = (parts: BomPartRow[], over: Partial<CadUploadRow> = {}) =>
      setup(packed(over), [], [], [], parts);
    const result = (made: ReturnType<typeof setup>) =>
      (last(made.updates) as { result: Record<string, unknown> }).result;

    it('attaches each drawing to the part of its name, its part number or its model file, and makes a part of its own of one that matched none', async () => {
      const post = jest.spyOn(cadEngineHttp, 'post');
      const made = sent(pump());
      holding(
        made,
        drawingsZip(
          { name: 'Drawings/Volute Housing rev B.pdf', data: 'housing' },
          { name: 'Drawings/SH-9.png', data: 'png' },
          { name: 'Drawings/Bearing cap.pdf', data: 'cap' },
          { name: 'Drawings/readme.txt', data: 'hello' },
        ),
      );
      await made.runner.tick();

      expect(post).not.toHaveBeenCalled();
      expect(made.bomItems.createForUpload).toHaveBeenCalledTimes(1);
      expect(
        (made.bomItems.createForUpload.mock.calls as unknown as unknown[][])[0]?.[0],
      ).toMatchObject({
        name: 'Bearing cap',
        partNumber: 'Bearing cap',
        parentItemId: 'asm',
        quantity: 1,
      });
      expect(made.updates.some((u) => 'created_item_ids' in u)).toBe(true);
      expect(drawingsStored(made)).toEqual([
        ['SH-9.png', 'image/png', 'png', 'p3'],
        ['Impeller.pdf', 'application/pdf', PDF, 'p1'],
        ['Volute Housing rev B.pdf', 'application/pdf', 'housing', 'p2'],
        ['Bearing cap.pdf', 'application/pdf', 'cap', 'item-1'],
      ]);
      expect(made.bomItems.setFile2dPathForUpload.mock.calls).toEqual([
        ['p3', 'bom/p3/2d/SH-9.png'],
        ['p1', 'bom/p1/2d/Impeller.pdf'],
        ['p2', 'bom/p2/2d/Volute Housing rev B.pdf'],
        ['item-1', 'bom/item-1/2d/Bearing cap.pdf'],
      ]);
      expect(rows(made)).toEqual([
        [
          'Drawings/Bearing cap.pdf',
          'same_name',
          'Bearing cap',
          'bom/item-1/2d/Bearing cap.pdf',
          'item-1',
          null,
        ],
        [
          'Drawings/Impeller.pdf',
          'same_name',
          'Impeller',
          'bom/p1/2d/Impeller.pdf',
          'p1',
          null,
        ],
        ['Drawings/SH-9.png', 'same_name', 'Shaft', 'bom/p3/2d/SH-9.png', 'p3', null],
        [
          'Drawings/Volute Housing rev B.pdf',
          'same_name',
          'Housing, cast',
          'bom/p2/2d/Volute Housing rev B.pdf',
          'p2',
          null,
        ],
      ]);
      expect(last(made.updates)).toMatchObject({ status: 'done' });
      expect(typeof last(made.updates).finished_at).toBe('string');
      expect(result(made)).toEqual({
        report: {
          schema_version: 1,
          units: 'mm',
          status: 'complete',
          inputs: [],
          assembly: [],
          parts: [],
          problems: [],
        },
        skipped: [{ path: 'Drawings/readme.txt', reason: 'not a STEP file' }],
        items: [],
        drawingsOnly: true,
        attachedDrawings: [
          { path: 'Drawings/Impeller.pdf', part: 'Impeller', itemIds: ['p1'] },
          { path: 'Drawings/SH-9.png', part: 'Shaft', itemIds: ['p3'] },
          {
            path: 'Drawings/Volute Housing rev B.pdf',
            part: 'Housing, cast',
            itemIds: ['p2'],
          },
          { path: 'Drawings/Bearing cap.pdf', part: 'Bearing cap', itemIds: ['item-1'] },
        ],
        unattachedDrawings: [],
      });
      expect(made.removed).toContainEqual(['cad-uploads/org/h.zip']);
      const [completed] = (
        made.audit.recordBestEffort.mock.calls as unknown as [
          { action: string; meta: Record<string, unknown> },
        ][]
      ).map(([event]) => event);
      expect(completed).toMatchObject({
        action: 'upload.completed',
        targetId: 'aaaaaa-1',
        meta: { fileName: 'pack.zip', parts: 0, items: 0 },
      });
    });

    it('keeps the drawing of a part that is on several lines with each of them, stored once', async () => {
      const shared = model('b1', 'bolt.step');
      const made = sent([
        inBom('a', 'Frame'),
        inBom('b1', 'Bolt', { parent_item_id: 'a', file_3d_path: shared }),
        inBom('b2', 'Bolt', { parent_item_id: 'a', quantity: 4, file_3d_path: shared }),
      ]);
      holding(made, zip([{ name: 'Bolt.pdf', data: PDF }]));
      await made.runner.tick();
      expect(drawingsStored(made)).toEqual([['Bolt.pdf', 'application/pdf', PDF, 'b1']]);
      expect(
        made.bomItems.setFile2dPathForUpload.mock.calls.map(([id, path]) => [id, path]),
      ).toEqual([
        ['b1', 'bom/b1/2d/Bolt.pdf'],
        ['b2', 'bom/b1/2d/Bolt.pdf'],
      ]);
      expect(result(made)).toMatchObject({
        attachedDrawings: [{ path: 'Bolt.pdf', part: 'Bolt', itemIds: ['b1', 'b2'] }],
        unattachedDrawings: [],
      });
    });

    it('leaves a part the drawing it already has, and takes the same file sent again for the one it has', async () => {
      const made = sent([
        inBom('p1', 'Gear', { file_2d_path: 'bom/p1/2d/by-hand.pdf' }),
        inBom('p2', 'Lid', { file_2d_path: 'bom/p2/2d/lid.pdf' }),
      ]);
      holding(
        made,
        zip([
          { name: 'Gear.pdf', data: PDF },
          { name: 'Lid.pdf', data: 'the lid drawing' },
        ]),
      );
      made.files.download.mockImplementation((path: string) =>
        Promise.resolve(
          Buffer.from(
            path === 'bom/p2/2d/lid.pdf'
              ? 'the lid drawing'
              : 'a drawing someone attached',
          ),
        ),
      );
      await made.runner.tick();
      expect(drawingsStored(made)).toEqual([]);
      expect(made.bomItems.setFile2dPathForUpload).not.toHaveBeenCalled();
      expect(rows(made)).toEqual([
        [
          'Gear.pdf',
          'same_name',
          'Gear',
          null,
          null,
          'Gear already has a drawing: a part keeps one drawing',
        ],
        ['Lid.pdf', 'same_name', 'Lid', 'bom/p2/2d/lid.pdf', 'p2', null],
      ]);
      expect(result(made)).toMatchObject({
        attachedDrawings: [{ path: 'Lid.pdf', part: 'Lid', itemIds: ['p2'] }],
        unattachedDrawings: [
          {
            path: 'Gear.pdf',
            reason: 'Gear already has a drawing: a part keeps one drawing',
          },
        ],
      });
      expect(last(made.updates)).toMatchObject({ status: 'done' });
    });

    it('is done even when a drawing cannot be unpacked or stored: each says why, and the others are with their parts', async () => {
      const made = sent(pump());
      holding(
        made,
        drawingsZip(
          { name: 'Drawings/Shaft.pdf', data: 'shaft' },
          { name: 'Drawings/Pump.pdf', data: 'x', encrypted: true },
        ),
      );
      made.files.uploadFile.mockImplementation(
        (file: { originalname: string }, _type, _user, _project, itemId) =>
          file.originalname === 'Shaft.pdf'
            ? Promise.reject(new Error('the store is away'))
            : Promise.resolve({ storagePath: `bom/${itemId}/2d/${file.originalname}` }),
      );
      await made.runner.tick();
      expect(last(made.updates)).toMatchObject({ status: 'done' });
      expect(result(made)).toMatchObject({
        attachedDrawings: [
          { path: 'Drawings/Impeller.pdf', part: 'Impeller', itemIds: ['p1'] },
        ],
        unattachedDrawings: [
          {
            path: 'Drawings/Shaft.pdf',
            reason: 'its copy could not be kept with the part',
          },
          { path: 'Drawings/Pump.pdf', reason: 'it is encrypted, so it was not read' },
        ],
      });
      expect(rows(made)).toContainEqual([
        'Drawings/Shaft.pdf',
        'same_name',
        'Shaft',
        null,
        null,
        'its copy could not be kept with the part',
      ]);
    });

    it('is refused when its BOM has no part: there is nothing to attach the drawings to, and it says to import the models first', async () => {
      const made = sent([]);
      holding(made, drawingsZip({ name: 'Drawings/Shaft.pdf', data: 'shaft' }));
      await made.runner.tick();
      expect(last(made.updates)).toMatchObject({
        status: 'failed',
        error_code: 'no_step_files',
        error_detail:
          'The archive holds no STEP files. It holds 2 .pdf. Drawings sent on their own are attached to the parts already in the BOM, and this BOM has no part yet, so there is nothing to attach them to. Import the 3D models first, then send this zip again.',
      });
      expect(made.files.uploadFile).not.toHaveBeenCalled();
      expect(made.drawingRows).toEqual([]);
      expect(made.removed).toEqual([]);
    });

    it('is refused as before when it is held: a held upload has no BOM, so no part its drawings could go to', async () => {
      const made = sent(pump(), { held: true, bom_id: null, project_id: null });
      holding(made, drawingsZip());
      await made.runner.tick();
      expect(last(made.updates)).toMatchObject({
        status: 'failed',
        error_code: 'no_step_files',
        error_detail:
          'The archive holds no STEP files. It holds 1 .pdf. Export your parts as STEP (AP242) and zip those.',
      });
      expect(made.partsRead.times).toBe(0);
      expect(made.files.uploadFile).not.toHaveBeenCalled();
    });

    it('is tried again when the parts of its BOM cannot be read, with nothing attached meanwhile', async () => {
      const made = sent(pump());
      holding(made, drawingsZip());
      made.partsRead.fails = true;
      await made.runner.tick();
      expect(last(made.updates)).toMatchObject({
        status: 'queued',
        error_detail: 'could not read the parts of the BOM: database down',
      });
      expect(made.files.uploadFile).not.toHaveBeenCalled();
    });

    it("leaves a pack that holds a model exactly as it was: its drawings go to the parts it creates, and its BOM's parts are not looked at", async () => {
      engineAnswers(report());
      const made = sent([
        inBom('p1', 'gear', { file_3d_path: model('p1', 'gear.step') }),
      ]);
      holding(made, pack());
      await made.runner.tick();
      expect(made.partsRead.times).toBe(0);
      expect(made.bomItems.createForUpload).toHaveBeenCalledTimes(1);
      expect(
        made.bomItems.setFile2dPathForUpload.mock.calls.map(([id, path]) => [id, path]),
      ).toEqual([['item-1', 'bom/item-1/2d/gear.pdf']]);
      expect(rows(made)).toEqual([
        ['Pack/gear.pdf', 'same_name', 'gear', 'bom/item-1/2d/gear.pdf', 'item-1', null],
      ]);
      expect(last(made.updates)).toMatchObject({
        status: 'done',
        result: { items: [{ id: 'item-1', definition: '0:1' }] },
      });
      expect(result(made)).not.toHaveProperty('drawingsOnly');
    });

    describe('with the Rust core, which reads every queued upload and refuses a zip with no STEP file', () => {
      const marked = (over: Partial<CadUploadRow> = {}) => ({
        status: 'materializing' as const,
        materialize_attempts: 1,
        result: { drawingsOnly: true },
        ...over,
      });
      beforeEach(() => {
        process.env.CAD_CORE = 'rust';
      });

      it('attaches the drawings of a zip that was started past the analyser, the same way', async () => {
        const post = jest.spyOn(cadEngineHttp, 'post');
        const made = sent(pump(), marked());
        holding(made, drawingsZip({ name: 'Drawings/unknown.pdf', data: 'x' }));
        await made.runner.tick();
        expect(made.rpcNames[0]).toBe('claim_next_analysed_upload');
        expect(post).not.toHaveBeenCalled();
        expect(made.bomItems.createForUpload).toHaveBeenCalledTimes(1);
        expect(
          made.bomItems.setFile2dPathForUpload.mock.calls.map(([id, path]) => [id, path]),
        ).toEqual([
          ['p1', 'bom/p1/2d/Impeller.pdf'],
          ['item-1', 'bom/item-1/2d/unknown.pdf'],
        ]);
        expect(last(made.updates)).toMatchObject({
          status: 'done',
          result: {
            drawingsOnly: true,
            attachedDrawings: [
              { path: 'Drawings/Impeller.pdf', part: 'Impeller', itemIds: ['p1'] },
              { path: 'Drawings/unknown.pdf', part: 'unknown', itemIds: ['item-1'] },
            ],
            unattachedDrawings: [],
          },
        });
      });

      it("refuses it there too when its BOM has no part, and hands a zip that holds a model after all to the analyser's queue", async () => {
        const empty = sent([], marked());
        holding(empty, drawingsZip());
        await empty.runner.tick();
        expect(last(empty.updates)).toMatchObject({
          status: 'failed',
          error_code: 'no_step_files',
        });
        expect(String(last(empty.updates).error_detail)).toContain(
          'Import the 3D models first',
        );

        const models = sent(pump(), marked());
        holding(models, pack());
        await models.runner.tick();
        expect(last(models.updates)).toEqual({ status: 'queued', result: null });
        expect(models.files.uploadFile).not.toHaveBeenCalled();
      });
    });
  });
});
