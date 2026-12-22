import { AxiosError } from 'axios';

import { modelPreviewsChanged } from '../../../common/model-preview-signal';
import { MeshTooLargeError } from '../../../modules/bom-items/services/step-converter.service';
import {
  ModelPreviewRunner,
  previewLanes,
} from '../../../modules/model-previews/model-preview.runner';

import type { ModelPreviewRow } from '../../../modules/model-previews/model-preview';

jest.setTimeout(60_000);

const STEP = 'u/p/bom-items/i/3d/1_bracket.step';
const STL = 'u/p/bom-items/i/3d/1_bracket.stl';
const POSTER = 'u/p/bom-items/i/3d/1_bracket.poster.webp';

function triangleStl(): Buffer {
  const bytes = Buffer.alloc(84 + 50);
  bytes.writeUInt32LE(1, 80);
  [0, 0, 0, 10, 0, 0, 0, 10, 0].forEach((value, k) =>
    bytes.writeFloatLE(value, 84 + 12 + k * 4),
  );
  return bytes;
}

const job = (over: Partial<ModelPreviewRow> = {}): ModelPreviewRow => ({
  source_path: STEP,
  organization_id: 'org',
  kind: 'cad',
  status: 'running',
  attempts: 1,
  run_after: '',
  requested_at: null,
  mesh_path: null,
  poster_path: null,
  thumbnail: null,
  triangles: null,
  error_code: null,
  error_detail: null,
  created_at: '',
  started_at: '',
  finished_at: null,
  ...over,
});

function setup(
  queue: ModelPreviewRow[],
  stored: Record<string, Buffer> = { [STEP]: Buffer.from('ISO-10303-21;') },
) {
  const store = {
    sync: jest.fn().mockResolvedValue(0),
    claimNext: jest.fn(async () => queue.shift() ?? null),
    finish: jest.fn().mockResolvedValue(true),
    fail: jest.fn().mockResolvedValue(undefined),
    waitingCount: jest.fn().mockResolvedValue(0),
    markShapelessLines: jest.fn().mockResolvedValue(1),
  };
  const files = {
    download: jest.fn(async (path: string) => stored[path] ?? null),
    putDerived: jest.fn(async (path: string, bytes: Buffer) => {
      stored[path] = bytes;
    }),
  };
  const converter = { convertStepToStl: jest.fn().mockResolvedValue(triangleStl()) };
  const runner = new ModelPreviewRunner(
    store as never,
    files as never,
    converter as never,
  );
  return { runner, store, files, converter, stored };
}

describe('ModelPreviewRunner', () => {
  afterEach(() => {
    delete process.env.MODEL_PREVIEW_RUNNER;
  });

  it('makes the mesh of a STEP file, stores it and its poster beside the file, and finishes the row with the thumbnail', async () => {
    const { runner, store, files, converter, stored } = setup([job()]);
    await runner.tick();

    expect(store.sync).toHaveBeenCalled();
    expect(converter.convertStepToStl).toHaveBeenCalledWith(
      Buffer.from('ISO-10303-21;'),
      'bracket.step',
    );
    expect(files.putDerived).toHaveBeenCalledWith(STL, triangleStl(), 'model/stl');
    expect(files.putDerived).toHaveBeenCalledWith(
      POSTER,
      expect.any(Buffer),
      'image/webp',
    );
    expect(stored[POSTER].subarray(0, 4).toString()).toBe('RIFF');
    expect(store.finish).toHaveBeenCalledWith(STEP, {
      meshPath: STL,
      posterPath: POSTER,
      thumbnail: expect.stringMatching(/^data:image\/png;base64,/),
      triangles: 1,
    });
    expect(store.fail).not.toHaveBeenCalled();
  });

  it('draws the pictures of a mesh that was uploaded as it is, without the engine', async () => {
    const mesh = 'u/p/bom-items/i/3d/2_cover.stl';
    const { runner, store, files, converter } = setup(
      [job({ source_path: mesh, kind: 'mesh' })],
      { [mesh]: triangleStl() },
    );
    await runner.tick();
    expect(converter.convertStepToStl).not.toHaveBeenCalled();
    expect(files.putDerived).toHaveBeenCalledTimes(1);
    expect(store.finish).toHaveBeenCalledWith(
      mesh,
      expect.objectContaining({
        meshPath: mesh,
        posterPath: 'u/p/bom-items/i/3d/2_cover.poster.webp',
        triangles: 1,
      }),
    );
  });

  it('finishes a model whose picture cannot be drawn: it is viewable without one', async () => {
    const { runner, store, converter } = setup([job()]);
    converter.convertStepToStl.mockResolvedValue(
      Buffer.from('solid empty\nendsolid empty'),
    );
    await runner.tick();
    expect(store.finish).toHaveBeenCalledWith(STEP, {
      meshPath: STL,
      posterPath: null,
      thumbnail: null,
      triangles: null,
    });
    expect(store.fail).not.toHaveBeenCalled();
  });

  it('closes a model the engine cannot read, one whose file is gone, and one whose mesh is too large', async () => {
    const rejected = setup([job()]);
    rejected.converter.convertStepToStl.mockRejectedValue(
      new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 422,
        data: { detail: 'Conversion failed' },
        statusText: '',
        headers: {},
        config: {} as never,
      }),
    );
    await rejected.runner.tick();
    expect(rejected.store.fail).toHaveBeenCalledWith(STEP, {
      code: 'engine_rejected',
      detail: 'Conversion failed',
      retryInSeconds: null,
    });
    expect(rejected.files.putDerived).not.toHaveBeenCalled();

    const gone = setup([job()], {});
    await gone.runner.tick();
    expect(gone.store.fail).toHaveBeenCalledWith(
      STEP,
      expect.objectContaining({ code: 'source_missing', retryInSeconds: null }),
    );
    expect(gone.converter.convertStepToStl).not.toHaveBeenCalled();

    const large = setup([job()]);
    large.converter.convertStepToStl.mockRejectedValue(
      new MeshTooLargeError('too large'),
    );
    await large.runner.tick();
    expect(large.store.fail).toHaveBeenCalledWith(
      STEP,
      expect.objectContaining({ code: 'mesh_too_large', retryInSeconds: null }),
    );
  });

  it('never sends a STEP with no shape to the engine: its lines under an assembly become specification lines, and it is closed as no_geometry', async () => {
    const nameOnly =
      "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = PRODUCT('ANODIZE COATING FOR','',' ',(#2));\n#3 = SHAPE_REPRESENTATION('',(#4),#5);\n#4 = AXIS2_PLACEMENT_3D('',#6,#7,#8);\nENDSEC;\nEND-ISO-10303-21;\n";
    const { runner, store, converter } = setup([job()], {
      [STEP]: Buffer.from(nameOnly),
    });
    await runner.tick();
    expect(converter.convertStepToStl).not.toHaveBeenCalled();
    expect(store.markShapelessLines).toHaveBeenCalledWith(STEP);
    expect(store.fail).toHaveBeenCalledWith(
      STEP,
      expect.objectContaining({ code: 'no_geometry', retryInSeconds: null }),
    );
    expect(store.finish).not.toHaveBeenCalled();
  });

  it('leaves a model for a later attempt when the engine is down, and goes on with the next one', async () => {
    const other = 'u/p/bom-items/j/3d/3_shaft.stp';
    const { runner, store, converter } = setup([job(), job({ source_path: other })], {
      [STEP]: Buffer.from('a'),
      [other]: Buffer.from('b'),
    });
    converter.convertStepToStl
      .mockRejectedValueOnce(new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED'))
      .mockResolvedValueOnce(triangleStl());
    await runner.tick();
    expect(store.fail).toHaveBeenCalledWith(
      STEP,
      expect.objectContaining({ code: 'service_unavailable', retryInSeconds: 30 }),
    );
    expect(store.finish).toHaveBeenCalledWith(
      other,
      expect.objectContaining({ meshPath: 'u/p/bom-items/j/3d/3_shaft.stl' }),
    );
  });

  it('survives a queue it cannot read: the next tick tries again', async () => {
    const { runner, store } = setup([]);
    store.sync.mockRejectedValueOnce(new Error('database unreachable'));
    await expect(runner.tick()).resolves.toBeUndefined();
    await runner.tick();
    expect(store.claimNext).toHaveBeenCalledTimes(1);
  });

  it('runs one tick at a time, and a model stored meanwhile is picked up before it stops', async () => {
    const queue = [job()];
    const { runner, store, converter } = setup(queue);
    let release!: (mesh: Buffer) => void;
    converter.convertStepToStl.mockReturnValueOnce(
      new Promise<Buffer>((resolve) => {
        release = resolve;
      }),
    );
    const first = runner.tick();
    await new Promise((resolve) => setImmediate(resolve));
    await runner.tick();
    expect(store.sync).toHaveBeenCalledTimes(1);
    queue.push(job({ source_path: 'u/p/bom-items/k/3d/4_new.step' }));
    runner.wake();
    release(triangleStl());
    await first;
    expect(store.sync).toHaveBeenCalledTimes(2);
    expect(store.finish).toHaveBeenCalledTimes(1);
    expect(store.fail).toHaveBeenCalledWith(
      'u/p/bom-items/k/3d/4_new.step',
      expect.objectContaining({ code: 'source_missing' }),
    );
  });

  it("wakes when a part's stored model changes, and does nothing at all when switched off", async () => {
    const { runner, store } = setup([]);
    runner.onModuleInit();
    modelPreviewsChanged();
    await new Promise((resolve) => setImmediate(resolve));
    expect(store.sync).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
    modelPreviewsChanged();
    await new Promise((resolve) => setImmediate(resolve));
    expect(store.sync).toHaveBeenCalledTimes(1);

    process.env.MODEL_PREVIEW_RUNNER = 'off';
    const off = setup([]);
    off.runner.onModuleInit();
    modelPreviewsChanged();
    off.runner.wake();
    await new Promise((resolve) => setImmediate(resolve));
    expect(off.store.sync).not.toHaveBeenCalled();
    off.runner.onModuleDestroy();
  });

  it('prepares one model at a time unless told otherwise, and never more than four', () => {
    expect(previewLanes({})).toBe(1);
    expect(previewLanes({ MODEL_PREVIEW_CONCURRENCY: '3' })).toBe(3);
    for (const bad of ['0', '5', '1.5', 'many', ''])
      expect(previewLanes({ MODEL_PREVIEW_CONCURRENCY: bad })).toBe(1);
  });
});
