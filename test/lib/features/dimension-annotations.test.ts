import { describe, expect, it } from 'vitest';

import {
  buildDimensionAnnotations,
  formatDimension,
  visibleAnnotations,
} from '@/lib/features/dimension-annotations';

describe('dimension annotation rules', () => {
  const feat = (type: string, variant: string, params: object, face_ids: number[]) => ({
    type,
    variant,
    params,
    face_ids,
  });
  const src = (...features: any[]) => ({ machining_features: { features } });

  it('a torus fillet is a radius callout and a pattern record is not a hole', () => {
    const list = buildDimensionAnnotations(
      src(
        feat('Edge', 'round', { radius_mm: 3, major_diameter_mm: 30 }, [7]),
        feat(
          'SimpleHole',
          'pcd_pattern',
          { hole_diameter_mm: 8, diameter_mm: 8, pcd_mm: 60, hole_count: 6 },
          [1, 2, 3],
        ),
      ),
    );
    expect(list.map((a) => a.label)).toEqual(['R3']);
  });

  it('a feature the engine could not size, or tied to no face, gets no callout', () => {
    expect(
      buildDimensionAnnotations(
        src(
          feat('SimpleHole', 'through', {}, [1]),
          feat('SimpleHole', 'through', { diameter_mm: 5 }, []),
          feat('CurvedWall', 'default', { area_mm2: 50 }, [4]),
        ),
      ),
    ).toEqual([]);
  });

  it('two features that share a face are one hole even at different reported positions', () => {
    const list = buildDimensionAnnotations(
      src(
        feat('SimpleHole', 'blind', { diameter_mm: 6, centroid: [0, 0, 0] }, [1, 2]),
        feat('SimpleHole', 'blind', { diameter_mm: 6, centroid: [0, 0, 9] }, [2, 3]),
      ),
    );
    expect(list).toHaveLength(1);
    expect(list[0]!.faceIds).toEqual([1, 2, 3]);
  });

  it('two holes of the same size at different positions are two features under one grouped callout', () => {
    const list = buildDimensionAnnotations(
      src(
        feat('SimpleHole', 'through', { diameter_mm: 6, centroid: [0, 0, 0] }, [1]),
        feat('SimpleHole', 'through', { diameter_mm: 6, centroid: [20, 0, 0] }, [2]),
      ),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      label: '2× Ø6',
      count: 2,
      instances: [[1], [2]],
      faceIds: [1, 2],
    });
  });

  it('different sizes never share a callout', () => {
    const list = buildDimensionAnnotations(
      src(
        feat('SimpleHole', 'through', { diameter_mm: 6, centroid: [0, 0, 0] }, [1]),
        feat('SimpleHole', 'through', { diameter_mm: 8, centroid: [20, 0, 0] }, [2]),
      ),
    );
    expect(list.map((a) => a.label).sort()).toEqual(['Ø6', 'Ø8']);
  });

  it('formats without trailing zeros and the mode filter splits diameter from radius', () => {
    expect(formatDimension(10)).toBe('10');
    expect(formatDimension(45.7549)).toBe('45.75');
    const list = buildDimensionAnnotations({
      feature_graph_v2: {
        features: [
          {
            id: 'hole',
            feature_type: 'SimpleHole',
            diameter_mm: 3,
            occurrences: [{ centroid: [0, 0, 0], face_ids: [1, 2] }],
          },
          {
            id: 'bend',
            feature_type: 'StraightBend',
            radius_mm: 0.5,
            occurrences: [{ centroid: [9, 0, 0], face_ids: [3, 4] }],
          },
        ],
      },
    } as any);
    expect(list).toHaveLength(2);
    expect(visibleAnnotations(list, 'off')).toEqual([]);
    expect(visibleAnnotations(list, 'diameter').every((a) => a.kind === 'diameter')).toBe(
      true,
    );
    expect(visibleAnnotations(list, 'radius').every((a) => a.kind === 'radius')).toBe(
      true,
    );
    expect(visibleAnnotations(list, 'all')).toHaveLength(list.length);
  });
});

const pmi = {
  dimensions: [
    {
      callout: 'Radius8@Cylinder Pattern1(4.75)',
      kind: 'radius',
      nominal_mm: 4.75,
      lower_mm: -0.15,
      upper_mm: 0.15,
      basic: false,
    },
    {
      callout: 'Diameter5@Simple Hole7(40.08)',
      kind: 'diameter',
      nominal_mm: 40.08,
      lower_mm: -0.1,
      upper_mm: 0.1,
      basic: false,
    },
    {
      callout: 'Diameter3@Simple Hole1(26.5)',
      kind: 'diameter',
      nominal_mm: 26.5,
      lower_mm: -0.25,
      upper_mm: 0.25,
      basic: false,
    },
    {
      callout: 'Radius1@Cylinder2(45.75)',
      kind: 'radius',
      nominal_mm: 45.75,
      lower_mm: -0.15,
      upper_mm: 0.15,
      basic: false,
    },
    {
      callout: 'DistanceBetween1@Cylinder13(6)',
      kind: 'curve length',
      nominal_mm: 6,
      lower_mm: null,
      upper_mm: null,
      basic: true,
    },
  ],
};

describe('PMI tolerances on callouts', () => {
  const feat = (type: string, variant: string, params: object, face_ids: number[]) => ({
    type,
    variant,
    params,
    face_ids,
  });
  const build = (features: any[], p: any = pmi) =>
    buildDimensionAnnotations({ machining_features: { features }, pmi: p });

  it('a radius and a diameter take the tolerance the STEP states for that size', () => {
    const list = build([
      feat('Edge', 'round', { radius_mm: 45.75, centroid: [0, 0, 0] }, [1]),
      feat('SimpleHole', 'blind', { diameter_mm: 40.08, centroid: [9, 0, 0] }, [2]),
    ]);
    expect(list.map((a) => a.label).sort()).toEqual(['R45.75 ±0.15', 'Ø40.08 ±0.1']);
    expect(list.find((a) => a.kind === 'radius')!.tolerance).toEqual({
      lowerMm: -0.15,
      upperMm: 0.15,
      callout: 'Radius1@Cylinder2(45.75)',
    });
  });

  it('a grouped callout carries the tolerance once: "4x R4.75 +/-0.15"', () => {
    const list = build([
      feat('Edge', 'round', { radius_mm: 4.75, centroid: [0, 0, 0] }, [1]),
      feat('Edge', 'round', { radius_mm: 4.75, centroid: [9, 0, 0] }, [2]),
    ]);
    expect(list[0]!.label).toBe('2× R4.75 ±0.15');
  });

  it('a size the PMI does not state gets no tolerance (never a general one)', () => {
    const list = build([
      feat('SimpleHole', 'blind', { diameter_mm: 9.6, centroid: [0, 0, 0] }, [1]),
    ]);
    expect(list[0]!.label).toBe('Ø9.6');
    expect(list[0]!.tolerance).toBeNull();
  });

  it('a radius is never given a diameter tolerance of the same number, nor the reverse', () => {
    const list = build([
      feat('Edge', 'round', { radius_mm: 26.5, centroid: [0, 0, 0] }, [1]),
    ]);
    expect(list[0]!.tolerance).toBeNull();
  });

  it('two PMI dimensions of the same size are ambiguous: no tolerance is shown', () => {
    const twice = {
      dimensions: [
        pmi.dimensions[3]!,
        {
          ...pmi.dimensions[3]!,
          callout: 'Radius9@Other(45.75)',
          lower_mm: -0.5,
          upper_mm: 0.5,
        },
      ],
    };
    const list = build(
      [feat('Edge', 'round', { radius_mm: 45.75, centroid: [0, 0, 0] }, [1])],
      twice,
    );
    expect(list[0]!.tolerance).toBeNull();
    expect(list[0]!.label).toBe('R45.75');
  });

  it('a basic dimension or one with no stored bounds has nothing to show', () => {
    const basic = {
      dimensions: [
        { kind: 'radius', nominal_mm: 6, lower_mm: null, upper_mm: null, basic: true },
      ],
    };
    expect(
      build(
        [feat('Edge', 'round', { radius_mm: 6, centroid: [0, 0, 0] }, [1])],
        basic,
      )[0]!.tolerance,
    ).toBeNull();
  });

  it('asymmetric bounds are written as +upper/-lower', () => {
    const asym = {
      dimensions: [
        { kind: 'diameter', nominal_mm: 8, lower_mm: -0.05, upper_mm: 0.2, basic: false },
      ],
    };
    expect(
      build(
        [feat('SimpleHole', 'blind', { diameter_mm: 8, centroid: [0, 0, 0] }, [1])],
        asym,
      )[0]!.label,
    ).toBe('Ø8 +0.2/−0.05');
  });

  it('a part with no PMI is unchanged', () => {
    expect(
      build(
        [feat('SimpleHole', 'blind', { diameter_mm: 8, centroid: [0, 0, 0] }, [1])],
        null,
      )[0]!.label,
    ).toBe('Ø8');
  });
});

describe('tolerance values keep the precision the file states', () => {
  it('0.015 is not rounded to 0.01 or 0.02', async () => {
    const { formatTolValue, formatTolerance } =
      await import('@/lib/features/dimension-annotations');
    expect(formatTolValue(0.015)).toBe('0.015');
    expect(formatTolValue(0.25)).toBe('0.25');
    expect(formatTolValue(0.1)).toBe('0.1');
    expect(formatTolerance({ lowerMm: -0.015, upperMm: 0.015, callout: null })).toBe(
      '±0.015',
    );
  });
});
