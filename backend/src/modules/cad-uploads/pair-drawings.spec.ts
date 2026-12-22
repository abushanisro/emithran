import {
  IN_BOM,
  linesOf,
  linesOfBom,
  pairDrawings,
  partWords,
  type BomPart,
  type DrawingPairing,
  type PairableItem,
} from './pair-drawings';

const line = (
  key: string,
  name: string,
  file: string,
  definition: string | null = null,
  volume: number | null = null,
  quantity = 1,
): PairableItem => ({
  key,
  parentKey: key.includes('.') ? key.slice(0, key.lastIndexOf('.')) : null,
  name,
  file,
  definition,
  quantity,
  measured:
    volume === null
      ? null
      : { volume, surfaceArea: 0, maxLength: 0, maxWidth: 0, maxHeight: 0 },
});
const told = (pairings: DrawingPairing[]): Record<string, string> =>
  Object.fromEntries(
    pairings.map((p) => [p.path, p.paired ? `${p.target.name} (${p.by})` : p.reason]),
  );

const FRONT =
  'Vacuum Casting - RFQ/100-20-00303_REV1_0/DOC000001004/100-20-00303_FRONT CVR-DEMO CE SPKR';
const SPEAKER =
  'Vacuum Casting - RFQ/100-20-00305_REV1_0/DOC000001008/100-20-00305_SPEAKER COVER-DEMO';
const RFQ: PairableItem[] = [
  line('0', 'Vacuum Casting - RFQ', ''),
  line('0.0', '100-20-00303_FRONT CVR-DEMO CE SPKR', `${FRONT}.STEP`),
  line('0.0.0', '101ONE-REF601-2-02953_Front Cover', `${FRONT}.STEP`, '0:2'),
  line('0.0.1', 'IUTB-M2-PennEngineering-3D-03-04-2020', `${FRONT}.STEP`, '0:3'),
  line('0.0.2', 'IUTB-M2-PennEngineering-3D-03-04-2020', `${FRONT}.STEP`, '0:3'),
  line('0.1', '100-20-00305_SPEAKER COVER-DEMO', `${SPEAKER}.STEP`, '1:1'),
];

describe('the words of a name that say which part it is', () => {
  it('leaves out the paper it is on and the kind of file it is', () => {
    expect(partWords('100-20-00303_FrontCover REV B (1)')).toEqual([
      '100',
      '20',
      '00303',
      'front',
      'cover',
    ]);
    expect(partWords('Bracket drawing sheet 1 of 2')).toEqual(['bracket']);
    expect(partWords('HOUSING_REV02_ISSUE 3 final PDF')).toEqual(['housing']);
    expect(partWords('gear-gear_GEAR')).toEqual(['gear']);
  });

  it('keeps a word that only starts like a revision, and a number that is part of the name', () => {
    expect(partWords('Reverb plate review')).toEqual(['reverb', 'plate', 'review']);
    expect(partWords('bracket-2')).toEqual(['bracket', '2']);
    expect(partWords('IUTB-M2')).toEqual(['iutb', 'm2']);
  });
});

describe("pairing a pack's drawings with its parts", () => {
  it('gives each drawing of the real pack to the model file of its name, in its folder', () => {
    const pairings = pairDrawings([`${FRONT}.pdf`, `${SPEAKER}.pdf`], RFQ);
    expect(told(pairings)).toEqual({
      [`${FRONT}.pdf`]: '100-20-00303_FRONT CVR-DEMO CE SPKR (same_name)',
      [`${SPEAKER}.pdf`]: '100-20-00305_SPEAKER COVER-DEMO (same_name)',
    });
    expect(
      pairings.map((p) =>
        p.paired ? [p.target.file !== null, p.target.definition] : null,
      ),
    ).toEqual([
      [true, null],
      [true, '1:1'],
    ]);
    expect(pairings.flatMap((p) => (p.paired ? [linesOf(p.target, RFQ)] : []))).toEqual([
      ['0.0'],
      ['0.1'],
    ]);
  });

  it('reads a name through its case, its punctuation, its revision and its sheet', () => {
    const items = [
      line('0', 'Pack', ''),
      line('0.0', 'base plate', 'models/Base_Plate.step', '0:1'),
      line('0.1', 'lid', 'models/LID.stp', '1:1'),
    ];
    expect(
      told(
        pairDrawings(
          ['drawings/base-plate.PDF', 'drawings/Lid REV B sheet 1 of 1.pdf'],
          items,
        ),
      ),
    ).toEqual({
      'drawings/base-plate.PDF': 'base plate (same_name)',
      'drawings/Lid REV B sheet 1 of 1.pdf': 'lid (same_name)',
    });
  });

  it("prefers the model of that name in the drawing's own folder, and refuses to choose between two elsewhere", () => {
    const items = [
      line('0', 'Pack', ''),
      line('0.0', 'cover', 'left/cover.step', '0:1'),
      line('0.1', 'cover', 'right/cover.step', '1:1'),
    ];
    const pairings = pairDrawings(['left/cover.pdf', 'docs/cover.pdf'], items);
    expect(pairings[0]).toMatchObject({
      paired: true,
      target: { file: 'left/cover.step' },
      by: 'same_name',
    });
    expect(pairings[1]).toEqual({
      path: 'docs/cover.pdf',
      paired: false,
      reason:
        '2 model files of the pack have its name (cover, cover), so it was not given to one of them',
    });
  });

  it('finds a part inside an assembly file by the words of its name, and every line that part is used on', () => {
    const items = [
      line('0', 'Gearbox', 'gearbox.step'),
      line('0.0', 'Housing', 'gearbox.step', '0:2'),
      line('0.1', 'Output Shaft', 'gearbox.step', '0:3'),
      line('0.2', 'Sub', 'gearbox.step'),
      line('0.2.0', 'Output Shaft', 'gearbox.step', '0:3'),
      line('0.2.1', 'Input Shaft', 'gearbox.step', '0:4'),
    ];
    const pairings = pairDrawings(
      [
        'DRG-1042 output shaft rev C.pdf',
        'housing.pdf',
        'shaft.pdf',
        'gearbox assembly drawing.pdf',
      ],
      items,
    );
    expect(told(pairings)).toEqual({
      'DRG-1042 output shaft rev C.pdf': 'Output Shaft (name_words)',
      'housing.pdf': 'Housing (name_words)',
      'shaft.pdf':
        'its name fits 2 parts of the pack equally (Output Shaft, Input Shaft), so it was not given to one of them',
      'gearbox assembly drawing.pdf': 'Gearbox (name_words)',
    });
    const shaft = pairings[0];
    expect(shaft.paired ? linesOf(shaft.target, items) : []).toEqual(['0.1', '0.2.0']);
    const gearbox = pairings[3];
    expect(gearbox.paired ? linesOf(gearbox.target, items) : []).toEqual(['0']);
  });

  it("keeps an assembly file's drawing with its main part too, when one part is nine tenths of the material the file holds", () => {
    const cover = [
      line('0', 'Cover with inserts', 'cover.step'),
      line('0.0', 'Cover body', 'cover.step', '0:2', 32_500),
      line('0.1', 'Insert M3', 'cover.step', '0:3', 60, 12),
    ];
    const [paired] = pairDrawings(['cover.pdf'], cover);
    expect(paired).toMatchObject({
      paired: true,
      by: 'same_name',
      target: { file: 'cover.step', definition: '0:2', name: 'Cover with inserts' },
    });
    expect(paired.paired ? linesOf(paired.target, cover) : []).toEqual(['0', '0.0']);

    const frame = [
      line('0', 'Frame', 'frame.step'),
      line('0.0', 'Bracket', 'frame.step', '0:2', 100_000),
      line('0.1', 'Kit', 'frame.step', null, null, 10),
      line('0.1.0', 'Spacer', 'frame.step', '0:3', 3_000, 5),
    ];
    const [alone] = pairDrawings(['frame.pdf'], frame);
    expect(alone).toMatchObject({
      paired: true,
      target: { file: 'frame.step', definition: null },
    });
    expect(alone.paired ? linesOf(alone.target, frame) : []).toEqual(['0']);

    const unmeasured = [
      line('0', 'Cover with inserts', 'cover.step'),
      line('0.0', 'Cover body', 'cover.step', '0:2', 32_500),
      line('0.1', 'Insert M3', 'cover.step', '0:3'),
    ];
    expect(pairDrawings(['cover.pdf'], unmeasured)[0]).toMatchObject({
      paired: true,
      target: { definition: null },
    });
  });

  it('does not go by a word too short to tell parts apart', () => {
    const items = [
      line('0', 'Pack', ''),
      line('0.0', 'M3', 'm3.step', '0:1'),
      line('0.1', 'Bracket', 'bracket.step', '1:1'),
      line('0.2', 'Lid', 'lid.step', '2:1'),
      line('0.3', '805', '805.step', '3:1'),
    ];
    expect(
      told(
        pairDrawings(
          ['screw M3 spec.pdf', 'Bracket 01.pdf', 'lid detail.pdf', 'spec 805 notes.pdf'],
          items,
        ),
      ),
    ).toEqual({
      'screw M3 spec.pdf': 'no part or model file of the pack shares its name',
      'Bracket 01.pdf': 'Bracket (name_words)',
      'lid detail.pdf': 'Lid (name_words)',
      'spec 805 notes.pdf': 'no part or model file of the pack shares its name',
    });
  });

  it('gives a drawing whose name says nothing to the only model beside it, when it is the only such drawing there', () => {
    const one = [line('0', 'Flange', 'flange.step', '0:1')];
    expect(told(pairDrawings(['scan0001.pdf'], one))).toEqual({
      'scan0001.pdf': 'Flange (only_model)',
    });
    expect(told(pairDrawings(['scan0001.pdf', 'scan0002.pdf'], one))).toEqual({
      'scan0001.pdf': 'no part or model file of the pack shares its name',
      'scan0002.pdf': 'no part or model file of the pack shares its name',
    });
    const folders = [
      line('0', 'Pack', ''),
      line('0.0', 'A', 'a/part.step', '0:1'),
      line('0.1', 'B', 'b/item.step', '1:1'),
    ];
    expect(told(pairDrawings(['a/scan.pdf', 'b/scan.pdf', 'scan.pdf'], folders))).toEqual(
      {
        'a/scan.pdf': 'A (only_model)',
        'b/scan.pdf': 'B (only_model)',
        'scan.pdf': 'no part or model file of the pack shares its name',
      },
    );
  });

  it('keeps one drawing a part: the one found by the earlier rule, then a PDF before a picture', () => {
    const items = [line('0', 'Flange', 'flange.step', '0:1')];
    expect(
      told(
        pairDrawings(
          ['flange.png', 'flange.pdf', 'flange detail rev A.pdf', 'scan.pdf'],
          items,
        ),
      ),
    ).toEqual({
      'flange.png':
        'flange.pdf is the drawing kept with Flange: a part keeps one drawing',
      'flange.pdf': 'Flange (same_name)',
      'flange detail rev A.pdf':
        'flange.pdf is the drawing kept with Flange: a part keeps one drawing',
      'scan.pdf': 'flange.pdf is the drawing kept with Flange: a part keeps one drawing',
    });
  });

  it('gives a file that opens with several lines no line of its own, yet finds its parts by name', () => {
    const items = [
      line('0', 'Pack', ''),
      line('0.0', 'Left Arm', 'arms.step', '0:1'),
      line('0.1', 'Right Arm', 'arms.step', '0:2'),
    ];
    expect(told(pairDrawings(['arms.pdf', 'left arm.pdf'], items))).toEqual({
      'arms.pdf': 'no part or model file of the pack shares its name',
      'left arm.pdf': 'Left Arm (name_words)',
    });
  });

  it('answers in the order asked, and the same whatever the order', () => {
    const drawings = [`${SPEAKER}.pdf`, 'unrelated.pdf', `${FRONT}.pdf`];
    const forward = pairDrawings(drawings, RFQ);
    expect(forward.map((p) => p.path)).toEqual(drawings);
    expect(told(pairDrawings([...drawings].reverse(), RFQ))).toEqual(told(forward));
    expect(pairDrawings([], RFQ)).toEqual([]);
    expect(told(pairDrawings(['a.pdf'], []))).toEqual({
      'a.pdf': 'no part or model file of the pack shares its name',
    });
  });
});

describe('pairing drawings sent on their own with the parts a BOM already holds', () => {
  const part = (id: string, name: string, over: Partial<BomPart> = {}): BomPart => ({
    id,
    parentId: null,
    name,
    partNumber: null,
    quantity: 1,
    modelFile: null,
    modelPath: null,
    ...over,
  });
  const withModel = (
    id: string,
    name: string,
    file: string,
    over: Partial<BomPart> = {},
  ): BomPart =>
    part(id, name, { modelFile: file, modelPath: `stored/${id}/${file}`, ...over });
  const GEARBOX: BomPart[] = [
    part('asm', 'Gearbox', { partNumber: 'GEARBOX-ab12cd-1' }),
    withModel('p1', 'Input Shaft', 'input_shaft.step', {
      parentId: 'asm',
      partNumber: 'INPUT-SHAFT-ab12cd-2',
    }),
    withModel('p2', 'Output Shaft', 'output_shaft.step', {
      parentId: 'asm',
      partNumber: 'OUTPUT-SHAFT-ab12cd-3',
    }),
    withModel('p3', 'Top cover, machined', 'lid_v2.step', {
      parentId: 'asm',
      partNumber: 'TC-07',
    }),
    part('p4', 'Gasket', { parentId: 'asm', partNumber: 'G-12' }),
  ];
  const pair = (drawings: string[], parts: BomPart[] = GEARBOX) =>
    pairDrawings(drawings, linesOfBom(parts), IN_BOM);

  it('reads a part as a line: its id, its model file, and its own name and part number as names a drawing may carry', () => {
    expect(linesOfBom(GEARBOX).slice(0, 2)).toEqual([
      {
        key: 'asm',
        parentKey: null,
        name: 'Gearbox',
        file: '',
        definition: 'asm',
        quantity: 1,
        measured: null,
        sameAs: ['Gearbox', 'GEARBOX-ab12cd-1'],
      },
      {
        key: 'p1',
        parentKey: 'asm',
        name: 'Input Shaft',
        file: 'input_shaft.step',
        definition: 'p1',
        quantity: 1,
        measured: null,
        sameAs: ['Input Shaft', 'INPUT-SHAFT-ab12cd-2'],
      },
    ]);
    expect(linesOfBom([part('x', 'Loose', { parentId: 'gone' })])[0]).toMatchObject({
      parentKey: null,
      sameAs: ['Loose'],
    });
  });

  it('gives a drawing to the part of its name, of its part number, or of its model file, each as the same name', () => {
    const pairings = pair([
      'Drawings/Input Shaft.pdf',
      'Drawings/G-12.pdf',
      'Drawings/TC-07 rev C sheet 1 of 2.pdf',
      'Drawings/Lid_V2.pdf',
      'Drawings/Gearbox.pdf',
    ]);
    expect(told(pairings)).toEqual({
      'Drawings/Input Shaft.pdf': 'Input Shaft (same_name)',
      'Drawings/G-12.pdf': 'Gasket (same_name)',
      'Drawings/TC-07 rev C sheet 1 of 2.pdf':
        'Lid_V2.pdf is the drawing kept with Top cover, machined: a part keeps one drawing',
      'Drawings/Lid_V2.pdf': 'Top cover, machined (same_name)',
      'Drawings/Gearbox.pdf': 'Gearbox (same_name)',
    });
    expect(
      pairings.flatMap((p) => (p.paired ? [linesOf(p.target, linesOfBom(GEARBOX))] : [])),
    ).toEqual([['p1'], ['p4'], ['p3'], ['asm']]);
  });

  it('goes by the words of a name where no name is the same, and does not choose between two parts that fit equally', () => {
    expect(
      told(pair(['DRG-204 output shaft rev B.pdf', 'shaft.pdf', 'bearing cap.pdf'])),
    ).toEqual({
      'DRG-204 output shaft rev B.pdf': 'Output Shaft (name_words)',
      'shaft.pdf':
        'its name fits 2 parts of the BOM equally (Input Shaft, Output Shaft), so it was not given to one of them',
      'bearing cap.pdf': 'no part of the BOM shares its name',
    });
  });

  it('does not choose between two parts of one name, and says they are parts of the BOM', () => {
    const twins = [withModel('a', 'Cover', 'cover.step'), part('b', 'Cover')];
    expect(told(pair(['cover.pdf'], twins))).toEqual({
      'cover.pdf':
        '2 parts of the BOM have its name (Cover, Cover), so it was not given to one of them',
    });
    expect(told(pair(['cover.pdf'], [withModel('a', 'Cover', 'cover.step')]))).toEqual({
      'cover.pdf': 'Cover (same_name)',
    });
  });

  it('keeps the drawing of a part that is on several lines with every one of them: they share one stored model', () => {
    const shared = { modelFile: 'bolt_m8.step', modelPath: 'stored/b1/bolt_m8.step' };
    const frame = [
      part('f', 'Frame'),
      part('b1', 'Bolt M8', { parentId: 'f', ...shared }),
      part('s', 'Sub frame', { parentId: 'f' }),
      part('b2', 'Bolt M8', { parentId: 's', quantity: 6, ...shared }),
    ];
    const lines = linesOfBom(frame);
    expect(lines.map((line) => line.definition)).toEqual(['f', 'b1', 's', 'b1']);
    const [bolt] = pairDrawings(['Bolt M8.pdf'], lines, IN_BOM);
    expect(bolt).toMatchObject({
      paired: true,
      by: 'same_name',
      target: { name: 'Bolt M8', definition: 'b1' },
    });
    expect(bolt.paired ? linesOf(bolt.target, lines) : []).toEqual(['b1', 'b2']);
  });

  it('gives a drawing whose name says nothing to the only part with a model, as in a pack', () => {
    const one = [
      part('asm', 'Kit'),
      withModel('p', 'Flange', 'flange.step', { parentId: 'asm' }),
    ];
    expect(told(pair(['scan0001.pdf'], one))).toEqual({
      'scan0001.pdf': 'Flange (only_model)',
    });
    expect(told(pair(['scan0001.pdf']))).toEqual({
      'scan0001.pdf': 'no part of the BOM shares its name',
    });
  });
});
