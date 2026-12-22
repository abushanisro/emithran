import { describe, expect, it } from 'vitest';

import {
  isAwaitingModelView,
  modelFileKind,
  MODEL_VIEW_EXPECTED_WITHIN_MS,
  previewPollMs,
} from '@/lib/models/model-view';

const NOW = Date.parse('2026-11-30T10:00:00Z');
const STEP = 'u/p/bom-items/i/3d/1795980790639_sample-bracket.step';
const STL = 'u/p/bom-items/i/3d/1795980790639_sample-bracket.stl';

describe('a model file', () => {
  it('is a CAD file the server makes a mesh from, a mesh drawn as it is, or never drawn', () => {
    for (const path of [STEP, 'a/b.STP', 'a/b.iges', 'a/b.IGS'])
      expect(modelFileKind(path)).toBe('cad');
    for (const path of [STL, 'a/b.OBJ']) expect(modelFileKind(path)).toBe('mesh');
    for (const path of ['a/b.sldprt', 'a/b.glb', 'a/b', '', null, undefined])
      expect(modelFileKind(path)).toBeNull();
  });

  it('is told by a signed link as by a path', () => {
    expect(
      modelFileKind(`https://store.example/bom-files/${STEP}?X-Amz-Signature=abc.stl`),
    ).toBe('cad');
    expect(
      modelFileKind(`https://store.example/bom-files/${STL}?X-Amz-Expires=3600`),
    ).toBe('mesh');
  });
});

describe('a part awaiting its model view', () => {
  it('shows a CAD file stored a short while ago', () => {
    expect(
      isAwaitingModelView({ file3dPath: STEP, updatedAt: '2026-11-30T09:59:30Z' }, NOW),
    ).toBe(true);
    expect(
      isAwaitingModelView(
        {
          file3dPath: STEP,
          updatedAt: new Date(NOW - MODEL_VIEW_EXPECTED_WITHIN_MS + 1_000).toISOString(),
        },
        NOW,
      ),
    ).toBe(true);
  });

  it('is not one whose mesh is shown, one with no model, or one stored long ago (it could not be prepared, or is not on its way)', () => {
    expect(
      isAwaitingModelView({ file3dPath: STL, updatedAt: '2026-11-30T09:59:30Z' }, NOW),
    ).toBe(false);
    expect(isAwaitingModelView({ updatedAt: '2026-11-30T09:59:30Z' }, NOW)).toBe(false);
    expect(
      isAwaitingModelView(
        {
          file3dPath: STEP,
          updatedAt: new Date(NOW - MODEL_VIEW_EXPECTED_WITHIN_MS).toISOString(),
        },
        NOW,
      ),
    ).toBe(false);
    expect(isAwaitingModelView({ file3dPath: STEP, updatedAt: 'not a date' }, NOW)).toBe(
      false,
    );
    expect(isAwaitingModelView({ file3dPath: STEP }, NOW)).toBe(false);
  });
});

describe('a viewer waiting for its model', () => {
  it('asks quickly at first, then less often', () => {
    expect([0, 5_000, 19_999].map(previewPollMs)).toEqual([1_500, 1_500, 1_500]);
    expect([20_000, 119_999].map(previewPollMs)).toEqual([3_000, 3_000]);
    expect([120_000, 3_600_000].map(previewPollMs)).toEqual([6_000, 6_000]);
  });
});
