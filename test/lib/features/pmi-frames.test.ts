import { describe, expect, it } from 'vitest';

import { gdtSymbol, layoutPmi, type PmiItem } from '@/lib/features/pmi-frames';

describe('PMI frame rules', () => {
  const callouts = [
    {
      id: 'd8-f1',
      kind: 'diameter',
      valueMm: 8,
      label: 'Ø8',
      faceIds: [1],
      count: 1,
      instances: [[1]],
      tolerance: null,
      featureType: 'SimpleHole',
    },
  ] as any;
  const dim = (feature: string, nominal: number, kind = 'diameter'): PmiItem => ({
    id: `d:${feature}:${nominal}`,
    kind: 'dimension',
    cad_feature: feature,
    dimension_kind: kind,
    nominal_mm: nominal,
  });
  const geo = (feature: string): PmiItem => ({
    id: `g:${feature}`,
    kind: 'geometric',
    type: 'position',
    zone_mm: 0.1,
    cad_feature: feature,
  });

  it('a feature dimensioned twice to different sizes that both exist is ambiguous', () => {
    const two = [...callouts, { ...callouts[0], id: 'd9-f2', valueMm: 9, label: 'Ø9' }];
    const f = layoutPmi([dim('Hole1', 8), dim('Hole1', 9), geo('Hole1')], two).frames[0]!;
    expect(f.annotationId).toBeNull();
    expect(f.via).toMatch(/more than one callout/);
  });

  it('a dimensioned feature with no callout of that size is not placed', () => {
    const f = layoutPmi([dim('Hole1', 12), geo('Hole1')], callouts).frames[0]!;
    expect(f.annotationId).toBeNull();
  });

  it('a radius dimension never anchors a diameter callout of the same number', () => {
    const f = layoutPmi([dim('Hole1', 8, 'radius'), geo('Hole1')], callouts).frames[0]!;
    expect(f.annotationId).toBeNull();
  });

  it('a curve-length dimension is not a size to place by', () => {
    const f = layoutPmi([dim('Hole1', 8, 'curve length'), geo('Hole1')], callouts)
      .frames[0]!;
    expect(f.annotationId).toBeNull();
  });

  it('no PMI is an empty layout', () => {
    expect(layoutPmi(null, callouts)).toEqual({ frames: [], datums: [], labelOnly: [] });
  });

  it('maps the symbols of the supported tolerance types', () => {
    expect([
      gdtSymbol('position'),
      gdtSymbol('flatness'),
      gdtSymbol('cylindricity'),
      gdtSymbol('perpendicularity'),
    ]).toEqual(['⌖', '⏥', '⌭', '⟂']);
    expect(gdtSymbol('unknown_type')).toBe('unknown_type');
  });
});
