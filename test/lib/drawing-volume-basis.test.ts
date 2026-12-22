import { describe, expect, it } from 'vitest';

import { drawingVolumeBasisText } from '@/lib/types/manufacturing';

const basis = (from: 'weight' | 'features', source: 'person' | 'drawing' | null) => ({
  volumeBasis: {
    from,
    known: source ? { weightG: 133_000, source, materialGrade: 'AL 6061' } : null,
    formAndFeaturesMm3: 1,
  },
});

describe('where the volume worked out from a drawing comes from', () => {
  it('says whose weight it is taken from', () => {
    expect(drawingVolumeBasisText(basis('weight', 'person'))).toBe(
      "From the finished weight entered for the part (133 kg) over the material's density.",
    );
    expect(drawingVolumeBasisText(basis('weight', 'drawing'))).toBe(
      "From the weight the drawing states (133 kg) over the material's density.",
    );
  });

  it('says when a known weight is not used', () => {
    expect(drawingVolumeBasisText(basis('features', 'person'))).toBe(
      'A weight is known (133 kg, the finished weight entered for the part) but is not used: see how it is worked out.',
    );
  });

  it('says nothing when no weight is known, or for a part measured before this was kept', () => {
    expect(drawingVolumeBasisText(basis('features', null))).toBeNull();
    expect(drawingVolumeBasisText({})).toBeNull();
  });
});
