import { clearSignedUrls } from '../../../modules/bom-items/services/signed-url-cache';
import {
  failureMessage,
  type ModelPreviewRow,
} from '../../../modules/model-previews/model-preview';
import {
  MAX_MODEL_VIEW_IDS,
  parseItemIds,
} from '../../../modules/model-previews/model-previews.controller';
import { ModelPreviewsService } from '../../../modules/model-previews/model-previews.service';

const STEP = 'u/p/bom-items/i/3d/1_bracket.step';
const STL = 'u/p/bom-items/i/3d/1_bracket.stl';
const POSTER = 'u/p/bom-items/i/3d/1_bracket.poster.webp';
const CALLER = { userId: 'user-1', token: 't' };

const row = (over: Partial<ModelPreviewRow> = {}): ModelPreviewRow => ({
  source_path: STEP,
  organization_id: 'org',
  kind: 'cad',
  status: 'queued',
  attempts: 0,
  run_after: '',
  requested_at: new Date().toISOString(),
  mesh_path: null,
  poster_path: null,
  thumbnail: null,
  triangles: null,
  error_code: null,
  error_detail: null,
  created_at: '',
  started_at: null,
  finished_at: null,
  ...over,
});

function setup(
  shown: string | null,
  found: ModelPreviewRow | null,
  requested: ModelPreviewRow | null = found,
) {
  const bomItems = {
    findShownModel: jest
      .fn()
      .mockResolvedValue({ file3dPath: shown, organizationId: 'org' }),
  };
  const files = {
    getSignedUrl: jest.fn(async (path: string) => `https://files/${path}?sig=1`),
  };
  const store = {
    find: jest.fn().mockResolvedValue(found),
    request: jest.fn().mockResolvedValue(requested),
  };
  const runner = { wake: jest.fn() };
  return {
    service: new ModelPreviewsService(
      bomItems as never,
      files as never,
      store as never,
      runner as never,
    ),
    bomItems,
    files,
    store,
    runner,
  };
}

describe('ModelPreviewsService', () => {
  beforeEach(() => {
    clearSignedUrls();
  });

  it('reads the part as the person asking before anything else', async () => {
    const { service, bomItems, store } = setup(null, null);
    bomItems.findShownModel.mockRejectedValue(new Error('not found'));
    await expect(service.of('item', CALLER)).rejects.toThrow('not found');
    expect(bomItems.findShownModel).toHaveBeenCalledWith('item', 't');
    expect(store.find).not.toHaveBeenCalled();
  });

  it('has nothing to draw for a part with no model', async () => {
    const { service, store } = setup(null, null);
    await expect(service.of('item', CALLER)).resolves.toEqual({ status: 'none' });
    expect(store.find).not.toHaveBeenCalled();
  });

  it("queues a model nobody has prepared yet, in the part's organization, and starts the runner", async () => {
    const { service, store, runner } = setup(STEP, null, row());
    await expect(service.of('item', CALLER)).resolves.toEqual({ status: 'preparing' });
    expect(store.request).toHaveBeenCalledWith(STEP, 'org', false);
    expect(runner.wake).toHaveBeenCalled();
  });

  it("does not touch the queue again while the person's last ask is fresh, or while the model is being made", async () => {
    const fresh = setup(STEP, row());
    await expect(fresh.service.of('item', CALLER)).resolves.toEqual({
      status: 'preparing',
    });
    expect(fresh.store.request).not.toHaveBeenCalled();
    const running = setup(STEP, row({ status: 'running' }));
    await expect(running.service.of('item', CALLER)).resolves.toEqual({
      status: 'preparing',
    });
    expect(running.store.request).not.toHaveBeenCalled();
    expect(running.runner.wake).not.toHaveBeenCalled();
  });

  it('hands out the mesh and the poster once ready, and the same links again on the next ask', async () => {
    const { service, files } = setup(
      STL,
      row({ status: 'ready', mesh_path: STL, poster_path: POSTER }),
    );
    const first = await service.of('item', CALLER);
    expect(first).toEqual({
      status: 'ready',
      modelUrl: `https://files/${STL}?sig=1`,
      fileName: 'bracket.stl',
      posterUrl: `https://files/${POSTER}?sig=1`,
    });
    await expect(service.of('item', CALLER)).resolves.toEqual(first);
    expect(files.getSignedUrl).toHaveBeenCalledTimes(2);
  });

  it('shows a mesh that has no poster yet, and has one made', async () => {
    const { service, store, runner } = setup(
      STL,
      null,
      row({ source_path: STL, kind: 'mesh' }),
    );
    await expect(service.of('item', CALLER)).resolves.toEqual({
      status: 'ready',
      modelUrl: `https://files/${STL}?sig=1`,
      fileName: 'bracket.stl',
    });
    expect(store.request).toHaveBeenCalledWith(STL, 'org', false);
    expect(runner.wake).toHaveBeenCalled();
  });

  it('still shows the model when its poster cannot be linked', async () => {
    const { service, files } = setup(
      STL,
      row({ status: 'ready', mesh_path: STL, poster_path: POSTER }),
    );
    files.getSignedUrl.mockImplementation(async (path: string) => {
      if (path === POSTER) throw new Error('store unreachable');
      return `https://files/${path}`;
    });
    await expect(service.of('item', CALLER)).resolves.toEqual({
      status: 'ready',
      modelUrl: `https://files/${STL}`,
      fileName: 'bracket.stl',
    });
  });

  it('says why a model could not be prepared, and leaves it closed unless the person asks for another try', async () => {
    const failed = row({
      status: 'failed',
      error_code: 'engine_rejected',
      error_detail: 'internal: /tmp/x.step status 2',
    });
    const closed = setup(STEP, failed);
    await expect(closed.service.of('item', CALLER)).resolves.toEqual({
      status: 'failed',
      message: failureMessage('engine_rejected'),
    });
    expect(closed.store.request).toHaveBeenCalledWith(STEP, 'org', false);
    expect(closed.runner.wake).not.toHaveBeenCalled();

    const retried = setup(STEP, failed, row());
    await expect(retried.service.of('item', CALLER, true)).resolves.toEqual({
      status: 'preparing',
    });
    expect(retried.store.request).toHaveBeenCalledWith(STEP, 'org', true);
    expect(retried.runner.wake).toHaveBeenCalled();
  });
});

describe('the model views a list asks for', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('are read as the person asking, for the ids given', async () => {
    const views = [
      {
        id: id(1),
        file3dPath: STL,
        fileStepPath: STEP,
        thumbnailUrl: 'data:image/png;base64,AAAA',
      },
    ];
    const bomItems = { findModelViews: jest.fn().mockResolvedValue(views) };
    const service = new ModelPreviewsService(
      bomItems as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(service.views([id(1)], CALLER)).resolves.toEqual(views);
    expect(bomItems.findModelViews).toHaveBeenCalledWith([id(1)], 't');
  });

  it('take a comma-separated list of ids, each once', () => {
    expect(parseItemIds(`${id(1)}, ${id(2)},${id(1)},`)).toEqual([id(1), id(2)]);
  });

  it('refuse no ids, too many, and anything that is not an id', () => {
    for (const none of [undefined, '', ' , '])
      expect(() => parseItemIds(none)).toThrow('itemIds is required');
    expect(() =>
      parseItemIds(
        Array.from({ length: MAX_MODEL_VIEW_IDS + 1 }, (_, n) => id(n)).join(','),
      ),
    ).toThrow('more than 100');
    expect(() => parseItemIds(`${id(1)},file_3d_path.ilike.*`)).toThrow('not an id');
    expect(
      parseItemIds(Array.from({ length: MAX_MODEL_VIEW_IDS }, (_, n) => id(n)).join(',')),
    ).toHaveLength(MAX_MODEL_VIEW_IDS);
  });
});
