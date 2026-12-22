import { describe, expect, it } from 'vitest';

import { centreOf, zoomOnto } from '@/lib/viewer/feature-zoom';

describe('bringing a feature into view', () => {
  it('keeps the direction the engineer is looking: only the aim and the distance change', () => {
    const { position, target } = zoomOnto(
      [10, 10, 10],
      [0, 0, 0],
      [5, 0, 20],
      Math.sqrt(3) * 2,
    );
    expect(target).toEqual([5, 0, 20]);
    position.forEach((c, i) => expect(c).toBeCloseTo([7, 2, 22][i]!, 6));
  });

  it('a camera on its own target looks from +Z', () => {
    expect(zoomOnto([1, 1, 1], [1, 1, 1], [0, 0, 0], 5).position).toEqual([0, 0, 5]);
  });

  it("aims at the occurrences' centre in 3D, not their plan at Z = 0", () => {
    expect(centreOf([{ centroid: [0, 0, 10] }, { centroid: [4, 2, 30] }])).toEqual([
      2, 1, 20,
    ]);
    expect(centreOf([{ centroid: null }])).toBeNull();
  });
});
