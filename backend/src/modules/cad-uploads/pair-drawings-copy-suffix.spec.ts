import { IN_BOM, pairDrawings, type PairableItem } from './pair-drawings';

const line = (name: string, over: Partial<PairableItem> = {}): PairableItem =>
  ({
    key: 'a',
    parentKey: null,
    name,
    file: `${name}.STEP`,
    definition: 'd',
    quantity: 1,
    measured: null,
    ...over,
  }) as PairableItem;

describe('a drawing and a model whose file name carries a browser copy number', () => {
  it('pairs the drawing with the part by the name without the copy number', () => {
    const [paired] = pairDrawings(
      ['ABC1-WXYZ-P29-R0.pdf'],
      [line('ABC1-WXYZ-P29-R0 (1)')],
      IN_BOM,
    );
    expect(paired).toMatchObject({ paired: true });
  });
  it('still leaves a drawing of another part unpaired', () => {
    const [paired] = pairDrawings(
      ['ABC1-WXYZ-P01-R2.pdf'],
      [line('ABC1-WXYZ-P29-R0 (1)')],
      IN_BOM,
    );
    expect(paired).toMatchObject({ paired: false });
  });
});

describe('the only model is not the home of a drawing of another part', () => {
  it('pairs a revision of the same part (r1 against r2) and a drawing that names no number', () => {
    expect(
      pairDrawings(['Front-Cover-R2.pdf'], [line('Front-Cover-R1')], IN_BOM)[0],
    ).toMatchObject({ paired: true });
    expect(pairDrawings(['Drawing.pdf'], [line('Front Cover')], IN_BOM)[0]).toMatchObject(
      { paired: true },
    );
  });
  it("does not pair a drawing whose part number is not the only part's, and says why", () => {
    expect(
      pairDrawings(['100-20-00304.pdf'], [line('100-20-00303')], IN_BOM)[0],
    ).toMatchObject({ paired: false, reason: expect.stringContaining('00304') });
  });
});
