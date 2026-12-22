import { AxiosError } from 'axios';

import {
  classifyFailure,
  failureMessage,
  fileNameOf,
  MAX_SERVICE_ATTEMPTS,
  MAX_TIMEOUT_ATTEMPTS,
  meshPathFor,
  needsRequest,
  posterPathFor,
  previewKindOf,
  previewStateOf,
  retryDelaySeconds,
  UnpreparableModel,
  type ModelPreviewRow,
} from '../../../modules/model-previews/model-preview';

const STEP = 'u/p/bom-items/i/3d/1795980790639_sample-bracket.step';
const STL = 'u/p/bom-items/i/3d/1795980790639_sample-bracket.stl';
const POSTER = 'u/p/bom-items/i/3d/1795980790639_sample-bracket.poster.webp';

const row = (over: Partial<ModelPreviewRow> = {}): ModelPreviewRow => ({
  source_path: STEP,
  organization_id: 'org',
  kind: 'cad',
  status: 'queued',
  attempts: 0,
  run_after: '2026-11-30T00:00:00Z',
  requested_at: null,
  mesh_path: null,
  poster_path: null,
  thumbnail: null,
  triangles: null,
  error_code: null,
  error_detail: null,
  created_at: '2026-11-30T00:00:00Z',
  started_at: null,
  finished_at: null,
  ...over,
});

const engineError = (status: number, body: unknown): AxiosError =>
  new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    undefined,
    undefined,
    { status, data: body, statusText: '', headers: {}, config: {} as never },
  );

describe('a stored model file', () => {
  it('is a CAD file that needs a mesh, a mesh drawn as it is, or not previewed', () => {
    for (const path of [STEP, 'a/1_x.STP', 'a/1_x.iges', 'a/1_x.IGS'])
      expect(previewKindOf(path)).toBe('cad');
    for (const path of [STL, 'a/1_x.OBJ']) expect(previewKindOf(path)).toBe('mesh');
    for (const path of [
      'a/1_x.sldprt',
      'a/1_x.glb',
      'a/no_extension',
      '',
      null,
      undefined,
    ])
      expect(previewKindOf(path)).toBeNull();
  });

  it('keeps its mesh and its poster beside it, under its own name', () => {
    expect(meshPathFor(STEP)).toBe(STL);
    expect(posterPathFor(STEP)).toBe(POSTER);
    expect(posterPathFor(STL)).toBe(POSTER);
    expect(meshPathFor(STEP)).toBe(meshPathFor(STEP));
    expect(fileNameOf(STL)).toBe('sample-bracket.stl');
  });
});

describe('a failed attempt', () => {
  it('is final at once when the engine says the file is at fault', () => {
    for (const status of [400, 413, 415, 422]) {
      const failure = classifyFailure(
        engineError(status, { detail: 'File content does not match STEP format.' }),
        1,
      );
      expect(failure).toEqual({
        code: 'engine_rejected',
        detail: 'File content does not match STEP format.',
        retryInSeconds: null,
      });
    }
    expect(
      classifyFailure(engineError(422, Buffer.from('{"detail":"Conversion failed"}')), 1)
        .detail,
    ).toBe('Conversion failed');
    expect(classifyFailure(engineError(422, Buffer.from('<html>')), 1).detail).toBe(
      'The CAD engine answered 422.',
    );
    expect(
      classifyFailure(
        engineError(422, {
          detail: 'Conversion failed: STEP file contains no solid geometry',
        }),
        1,
      ),
    ).toMatchObject({ code: 'no_geometry', retryInSeconds: null });
  });

  it('is final at once when the file is gone or its mesh is too large', () => {
    expect(
      classifyFailure(
        new UnpreparableModel('source_missing', 'Nothing is stored there.'),
        1,
      ),
    ).toMatchObject({ code: 'source_missing', retryInSeconds: null });
    expect(
      classifyFailure(new UnpreparableModel('mesh_too_large', 'Too large.'), 1),
    ).toMatchObject({ code: 'mesh_too_large', retryInSeconds: null });
  });

  it('is waited out when the service is down, busy or misconfigured, and given up on only after about an hour', () => {
    const outages = [
      engineError(503, {}),
      engineError(429, {}),
      engineError(401, {}),
      new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED'),
      new Error('circuit open'),
      'a string',
    ];
    for (const outage of outages)
      expect(classifyFailure(outage, 1)).toMatchObject({
        code: 'service_unavailable',
        retryInSeconds: 30,
      });
    expect(
      classifyFailure(engineError(503, {}), MAX_SERVICE_ATTEMPTS - 1).retryInSeconds,
    ).toBe(900);
    expect(
      classifyFailure(engineError(503, {}), MAX_SERVICE_ATTEMPTS).retryInSeconds,
    ).toBeNull();
    let waited = 0;
    for (let attempt = 1; attempt < MAX_SERVICE_ATTEMPTS; attempt++)
      waited += retryDelaySeconds(attempt);
    expect(waited).toBeGreaterThan(45 * 60);
  });

  it('counts a model that takes too long against the file after a few attempts', () => {
    const timeout = new AxiosError('timeout of 300000ms exceeded', 'ECONNABORTED');
    expect(classifyFailure(timeout, 1)).toMatchObject({
      code: 'conversion_timeout',
      retryInSeconds: 30,
    });
    expect(classifyFailure(timeout, MAX_TIMEOUT_ATTEMPTS)).toMatchObject({
      code: 'conversion_timeout',
      retryInSeconds: null,
    });
  });

  it('waits longer each time, never more than 15 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelaySeconds)).toEqual([
      30, 60, 120, 240, 480, 900, 900, 900,
    ]);
  });

  it("is explained to the person in fixed words, never the error's own", () => {
    expect(failureMessage('engine_rejected')).toContain(
      'could not be read as a 3D model',
    );
    expect(failureMessage('service_unavailable')).toContain('by itself');
    expect(failureMessage('something new')).toBe(
      'This model could not be prepared for viewing.',
    );
    expect(failureMessage(null)).toBe('This model could not be prepared for viewing.');
  });
});

describe('what a viewer is told', () => {
  it('nothing to draw for a part with no model or a file that is never drawn', () => {
    expect(previewStateOf(null, null)).toEqual({ status: 'none' });
    expect(previewStateOf('a/1_x.sldprt', null)).toEqual({ status: 'none' });
  });

  it('a CAD file is being prepared until its mesh is ready', () => {
    expect(previewStateOf(STEP, null)).toEqual({ status: 'preparing' });
    expect(previewStateOf(STEP, row())).toEqual({ status: 'preparing' });
    expect(previewStateOf(STEP, row({ status: 'running' }))).toEqual({
      status: 'preparing',
    });
    expect(
      previewStateOf(STEP, row({ status: 'ready', mesh_path: STL, poster_path: POSTER })),
    ).toEqual({ status: 'ready', meshPath: STL, posterPath: POSTER });
    expect(previewStateOf(STEP, row({ status: 'ready', mesh_path: STL }))).toEqual({
      status: 'ready',
      meshPath: STL,
    });
  });

  it('why, when it could not be prepared', () => {
    expect(
      previewStateOf(
        STEP,
        row({
          status: 'failed',
          error_code: 'engine_rejected',
          error_detail: '/tmp/cad-files/tmpab12.step: status 2',
        }),
      ),
    ).toEqual({ status: 'failed', message: failureMessage('engine_rejected') });
  });

  it('that a file with no 3D shape at all (a specification listed in an assembly) has nothing to try again, and its 2D document is what it has', () => {
    expect(
      previewStateOf(STEP, row({ status: 'failed', error_code: 'no_geometry' })),
    ).toEqual({
      status: 'failed',
      message: failureMessage('no_geometry'),
      noShape: true,
    });
    expect(failureMessage('no_geometry')).toMatch(/specification.*2D document/);
  });

  it('a mesh is drawn as it is, with its poster when one was made', () => {
    expect(previewStateOf(STL, null)).toEqual({ status: 'ready', meshPath: STL });
    expect(
      previewStateOf(STL, row({ status: 'ready', mesh_path: STL, poster_path: POSTER })),
    ).toEqual({ status: 'ready', meshPath: STL, posterPath: POSTER });
    expect(
      previewStateOf(STL, row({ source_path: STL, kind: 'mesh', status: 'running' })),
    ).toEqual({ status: 'ready', meshPath: STL });
    expect(
      previewStateOf(
        STL,
        row({
          source_path: STL,
          kind: 'mesh',
          status: 'failed',
          error_code: 'source_missing',
        }),
      ),
    ).toEqual({ status: 'ready', meshPath: STL });
  });
});

describe('a person opening a part', () => {
  const now = Date.parse('2026-11-30T00:01:00Z');

  it('touches the queue for a model with no preview, a waiting one not asked for lately, and one given up on', () => {
    expect(needsRequest(null, now)).toBe(true);
    expect(needsRequest(row(), now)).toBe(true);
    expect(needsRequest(row({ requested_at: '2026-11-30T00:00:30Z' }), now)).toBe(true);
    expect(needsRequest(row({ status: 'failed' }), now)).toBe(true);
  });

  it('leaves it alone while their last ask is fresh, and when it is running or ready', () => {
    expect(needsRequest(row({ requested_at: '2026-11-30T00:00:50Z' }), now)).toBe(false);
    expect(needsRequest(row({ status: 'running' }), now)).toBe(false);
    expect(needsRequest(row({ status: 'ready', mesh_path: STL }), now)).toBe(false);
  });
});
