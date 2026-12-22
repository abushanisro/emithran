import { describe, expect, it } from 'vitest';

import {
  drawingMeasureStatusText,
  drawingVolumeLeftOut,
} from '@/lib/types/manufacturing';

describe('how far the volume worked out from a drawing may be off', () => {
  it('is the most the unmeasured features could take out together, and that as a share of the volume', () => {
    expect(
      drawingVolumeLeftOut({
        volumeMm3: 1000,
        unmeasured: [
          { feature: 'A bore', upToMm3: 600 },
          { feature: 'A pocket', upToMm3: null },
          { feature: 'A step', upToMm3: 50 },
        ],
      }),
    ).toEqual({ upToMm3: 650, share: 0.65, features: 3, bounded: 2 });
  });

  it('is never more than the volume itself', () => {
    expect(
      drawingVolumeLeftOut({
        volumeMm3: 1000,
        unmeasured: [
          { feature: 'A bore', upToMm3: 900 },
          { feature: 'A bore', upToMm3: 900 },
        ],
      }),
    ).toEqual({ upToMm3: 1000, share: 1, features: 2, bounded: 2 });
  });

  it('counts a feature that cannot be bounded too: the summary and the list give the same number', () => {
    expect(
      drawingVolumeLeftOut({
        volumeMm3: 1000,
        unmeasured: [{ feature: 'A other', upToMm3: null }],
      }),
    ).toEqual({ upToMm3: 0, share: 0, features: 1, bounded: 0 });
  });

  it('is nothing when no feature was left out, or for a part measured before these were kept', () => {
    expect(drawingVolumeLeftOut({ volumeMm3: 1000, unmeasured: [] })).toBeNull();
    expect(drawingVolumeLeftOut({ volumeMm3: 1000 })).toBeNull();
  });
});

describe("a drawing measurement's state", () => {
  it('says estimated, and whether every feature read is in it', () => {
    expect(drawingMeasureStatusText({ status: 'complete', unmeasured: [] })).toBe(
      'Estimated from the drawing · every feature read is measured',
    );
    expect(
      drawingMeasureStatusText({
        status: 'incomplete',
        unmeasured: [
          { feature: 'A bore', upToMm3: 5 },
          { feature: 'A slot', upToMm3: null },
        ],
      }),
    ).toBe('Estimated from the drawing · incomplete: 2 features are not measured');
    expect(drawingMeasureStatusText({ status: 'weight', unmeasured: [] })).toBe(
      'Estimated from the drawing · volume from the known weight',
    );
    expect(
      drawingMeasureStatusText({ unmeasured: [{ feature: 'A bore', upToMm3: 5 }] }),
    ).toBe('Estimated from the drawing · incomplete: one feature is not measured');
  });
});
