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
    const [paired] = pairDrawings(['PART-P29-R0.pdf'], [line('PART-P29-R0 (1)')], IN_BOM);
    expect(paired).toMatchObject({ paired: true });
  });
  it('still leaves a drawing of another part unpaired', () => {
    const [paired] = pairDrawings(['PART-P01-R2.pdf'], [line('PART-P29-R0 (1)')], IN_BOM);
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

describe('a model and its drawing at different revisions, sent in two zips', () => {
  const parts = [
    line('PART-P01-R2', { key: 'p01', definition: 'p01' }),
    line('PART-P03-R0 (1)', { key: 'p03', definition: 'p03' }),
    line('PART-P06-R1', { key: 'p06', definition: 'p06', file: 'PART-P06-R1.stp' }),
  ];
  const paired = (drawing: string) => pairDrawings([drawing], parts, IN_BOM)[0];

  it('pairs each drawing with its own part by name, whatever the revision and the copy number', () => {
    expect(paired('PART-P01-R2.pdf')).toMatchObject({
      paired: true,
      by: 'same_name',
      target: { definition: 'p01' },
    });
    expect(paired('PART-P03-R1.pdf')).toMatchObject({
      paired: true,
      by: 'same_name',
      target: { definition: 'p03' },
    });
    expect(paired('PART-P06-R2.pdf')).toMatchObject({
      paired: true,
      by: 'same_name',
      target: { definition: 'p06' },
    });
  });

  it('still gives no part a drawing of a part number the BOM does not hold', () => {
    expect(paired('PART-P29-R0.pdf')).toMatchObject({ paired: false });
  });

  it('keeps a revision mark that is the only number in a name', () => {
    const [a, b] = [
      pairDrawings(
        ['Bracket R1.pdf'],
        [line('Bracket R1', { key: 'x', definition: 'x' })],
        IN_BOM,
      )[0],
      pairDrawings(
        ['Bracket R1.pdf'],
        [
          line('Bracket R1', { key: 'x', definition: 'x' }),
          line('Bracket R2', { key: 'y', definition: 'y' }),
        ],
        IN_BOM,
      )[0],
    ];
    expect(a).toMatchObject({ paired: true });
    expect(b).toMatchObject({ paired: true, target: { definition: 'x' } });
  });
});
