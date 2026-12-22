import {
  designationUnits,
  matchStatedMaterial,
  similarMaterials,
  type StatedCandidate,
} from './stated-material';

type Row = Omit<StatedCandidate, 'id' | 'material'> & { id: string; material: string };
const row = (
  material: string,
  over: Partial<Omit<StatedCandidate, 'id' | 'material'>> = {},
): Row => ({
  id: material,
  material,
  materialGrade: material,
  materialGroup: 'Ferrous & Non-Ferrous',
  materialType: null,
  densityKgM3: null,
  ...over,
});
const aluminium = (
  name: string,
  densityKgM3: number,
  over: Partial<Omit<StatedCandidate, 'id' | 'material'>> = {},
) => row(name, { materialType: 'Aluminum', densityKgM3, ...over });
const steel = (
  name: string,
  over: Partial<Omit<StatedCandidate, 'id' | 'material'>> = {},
) => row(name, { materialType: 'Steel', densityKgM3: 7870, ...over });

const MACHINING = [
  aluminium('Generic Aluminum, ANSI 6061', 2700),
  aluminium('Generic Aluminum, ANSI 6061 (LD30)', 2770),
  aluminium('Generic Aluminum, ANSI 6082', 2700, { dinStandard: 'EN AW-6082' }),
  aluminium('Generic Aluminum, ANSI 7075', 2810),
  row('Generic Titanium, Ti-5Al-2.5Sn', { materialType: 'Titanium', densityKgM3: 4480 }),
  row('Generic Titanium, Ti-6Al-4V', { materialType: 'Titanium', densityKgM3: 4430 }),
  row('SS304', {
    materialType: 'Stainless Steel',
    densityKgM3: 8000,
    dinStandard: '1.4301',
  }),
  row('Generic Stainless Steel, AISI 316', {
    materialType: 'Stainless Steel',
    densityKgM3: 8073,
  }),
  row('Generic Stainless Steel, AISI 316L', {
    materialType: 'Stainless Steel',
    densityKgM3: 8000,
  }),
  row('Generic ASTM Grade 45 GJL', { materialType: 'Cast Iron', densityKgM3: 7200 }),
  steel('Generic Steel, Hot Worked (C 45 / EN 1.0503)'),
  steel('Generic Steel, AISI 4140, Machined', { densityKgM3: 7880 }),
];
const taken = (stated: string, rows: Row[] = MACHINING, elsewhere: Row[] = []) => {
  const match = matchStatedMaterial(stated, rows, elsewhere);
  return match.material
    ? match.material.material
    : `${match.found}: ${match.options.map((o) => o.material.material).join(' | ') || 'nothing'}`;
};

describe('the designations a stated material carries', () => {
  it('are its words that bear a digit, without a temper or a condition', () => {
    expect(designationUnits('AL 6061-T6')).toEqual(['6061']);
    expect(designationUnits('AA7075-T651')).toEqual(['AA7075']);
    expect(designationUnits('EN AW-6082 T6')).toEqual(['AW-6082']);
    expect(designationUnits('Ti-6Al-4V')).toEqual(['Ti-6Al-4V']);
    expect(designationUnits('X5CrNi18-10 (1.4301)')).toEqual(['X5CrNi18-10', '1.4301']);
    expect(designationUnits('5052-H32, sheet')).toEqual(['5052']);
    expect(designationUnits('Aluminum 6061 T6 0 Cold Formed')).toEqual(['6061']);
  });

  it('a letter or two before a short number is part of its name: "C 45" is C45, never 45', () => {
    expect(designationUnits('C 45')).toEqual(['C45']);
    expect(designationUnits('EN 8')).toEqual(['EN8']);
    expect(designationUnits('Steel 45')).toEqual(['45']);
  });

  it('are none when the text names a kind of material and no grade', () => {
    expect(designationUnits('Mild steel')).toEqual([]);
    expect(designationUnits('Aluminium')).toEqual([]);
    expect(designationUnits('')).toEqual([]);
  });
});

describe('a stated material among the materials of its process', () => {
  it('is the material that carries its designation, whatever is written around it', () => {
    expect(taken('AL 6061-T6')).toBe('Generic Aluminum, ANSI 6061');
    expect(taken('Aluminum 6061 T6 0 Cold Formed')).toBe('Generic Aluminum, ANSI 6061');
    expect(taken('6061')).toBe('Generic Aluminum, ANSI 6061');
    expect(taken('AA7075-T651')).toBe('Generic Aluminum, ANSI 7075');
    expect(taken('Ti-6Al-4V')).toBe('Generic Titanium, Ti-6Al-4V');
    expect(taken('AISI 4140, hardened')).toBe('Generic Steel, AISI 4140, Machined');
    expect(taken('SS 304')).toBe('SS304');
  });

  it("is found by another standard's name of it, where the database holds that name", () => {
    expect(taken('EN AW-6082 T6')).toBe('Generic Aluminum, ANSI 6082');
    expect(taken('1.4301')).toBe('SS304');
    expect(matchStatedMaterial('1.4301', MACHINING, []).reason).toMatch(
      /^Found in the database: .*1\.4301/,
    );
  });

  it('is never a material that only shares a number or a word with it', () => {
    expect(taken('C45')).toBe('Generic Steel, Hot Worked (C 45 / EN 1.0503)');
    expect(taken('C 45')).toBe('Generic Steel, Hot Worked (C 45 / EN 1.0503)');
    expect(taken('AL 2011-T3')).toBe('nowhere: nothing');
    expect(taken('SS316L')).toBe('Generic Stainless Steel, AISI 316L');
    expect(
      taken(
        'SS316L',
        MACHINING.filter((m) => m.material !== 'Generic Stainless Steel, AISI 316L'),
      ),
    ).toBe('nowhere: nothing');
    expect(taken('6061', [aluminium('Generic Alloy 16061', 2700)])).toBe(
      'nowhere: nothing',
    );
  });

  it('tells EN AW-6101A from 6101, the A-grade by its own row and the plain grade by its own', () => {
    const busbar = [
      aluminium('Generic Aluminum, ANSI 6101', 2700, { astmStandard: 'ASTM B317' }),
      aluminium('Generic Aluminum, ANSI 6101A', 2700),
    ];
    for (const stated of [
      'EN AW-6101A T6',
      'EN AW 6101A',
      'ENAW-6101A-T6',
      '6101A-T6',
      'AA 6101A',
    ])
      expect(taken(stated, busbar)).toBe('Generic Aluminum, ANSI 6101A');
    for (const stated of ['EN AW-6101 T6', '6101-T6', 'AL6101'])
      expect(taken(stated, busbar)).toBe('Generic Aluminum, ANSI 6101');
  });

  it('decides nothing when the text could be more than one of them: they are offered, each with what tells them apart', () => {
    const two = matchStatedMaterial('6061 or 6082', MACHINING, []);
    expect(two).toMatchObject({ found: 'in_process', material: null });
    expect(two.options.map((o) => o.material.material)).toEqual([
      'Generic Aluminum, ANSI 6061',
      'Generic Aluminum, ANSI 6082',
    ]);
    expect(two.options[0]!.why).toMatch(/density 2700 kg\/m³\.$/);
    expect(two.reason).toMatch(/more than one material/);
    const twins = [aluminium('Alloy 5083 (A)', 2660), aluminium('Alloy 5083 (B)', 2900)];
    expect(matchStatedMaterial('AL 5083', twins, [])).toMatchObject({
      found: 'in_process',
      material: null,
    });
  });

  it('is not looked up when the text names no grade, or one the database does not hold', () => {
    expect(matchStatedMaterial('Mild steel', MACHINING, [])).toMatchObject({
      found: 'nowhere',
      material: null,
      options: [],
      reason: '"Mild steel" names no grade to look up in the database.',
    });
    expect(matchStatedMaterial('EN8', MACHINING, [])).toMatchObject({
      found: 'nowhere',
      material: null,
      options: [],
      reason: '"EN8" is not in the database.',
    });
  });

  it("a material the database's own alias table names is taken on that table's word", () => {
    const match = matchStatedMaterial(
      'LD30',
      MACHINING,
      [],
      new Set(['Generic Aluminum, ANSI 6061 (LD30)']),
    );
    expect(match.material?.material).toBe('Generic Aluminum, ANSI 6061 (LD30)');
  });
});

describe('a stated material the database holds for another process only', () => {
  const FORGING = [
    steel('Steel, Hot Worked, AISI 1045', {
      ultimateTensileStrength: 625,
      hardness: 180,
      hardnessSystem: 'Brinell',
    }),
    steel('Steel, Hot Worked, AISI 1018', {
      densityKgM3: 7850,
      ultimateTensileStrength: 440,
      hardness: 125,
      hardnessSystem: 'Brinell',
    }),
    steel('Steel, Alloy, AISI 4340', {
      densityKgM3: 7850,
      ultimateTensileStrength: 1100,
      hardness: 320,
      hardnessSystem: 'Brinell',
    }),
    aluminium('Aluminum, ANSI 6082', 2700, { ultimateTensileStrength: 310 }),
  ];
  const ELSEWHERE = [
    steel('Generic Steel, Hot Worked (C 45 / EN 1.0503)', {
      ultimateTensileStrength: 630,
      hardness: 190,
      hardnessSystem: 'Brinell',
    }),
  ];

  it("is answered with the process's materials closest to it: of its type, by the properties both have on file, the closest first", () => {
    const match = matchStatedMaterial('C45', FORGING, ELSEWHERE);
    expect(match).toMatchObject({ found: 'elsewhere', material: null });
    expect(match.reason).toBe(
      '"C45" is in the database as Generic Steel, Hot Worked (C 45 / EN 1.0503) (Ferrous & Non-Ferrous), which is not a material of this process. These are the process\'s materials closest to it.',
    );
    expect(match.options.map((o) => o.material.material)).toEqual([
      'Steel, Hot Worked, AISI 1045',
      'Steel, Hot Worked, AISI 1018',
      'Steel, Alloy, AISI 4340',
    ]);
    expect(match.options[0]!.why).toBe(
      'Same type (Steel): density 7870 against 7870 kg/m³, tensile strength 625 against 630 MPa, hardness 180 against 190 Brinell.',
    );
  });

  it('compares a hardness only with one of the same scale, and offers a material with nothing to compare after those that have', () => {
    const reference = steel('Reference', { hardness: 60, hardnessSystem: 'Rockwell C' });
    const options = similarMaterials(reference, [
      steel('No figures', { densityKgM3: null }),
      steel('Brinell only', { hardness: 60, hardnessSystem: 'Brinell' }),
    ]);
    expect(options.map((o) => o.material.material)).toEqual([
      'Brinell only',
      'No figures',
    ]);
    expect(options[0]!.why).toBe('Same type (Steel): density 7870 against 7870 kg/m³.');
    expect(options[1]!.why).toBe('Same type (Steel): no property on file to compare.');
  });

  it("offers the process's other materials, said to be of another type, when it has none of the type", () => {
    const options = similarMaterials(
      row('Reference brass', { materialType: 'Brass', densityKgM3: 8500 }),
      FORGING,
      2,
    );
    expect(options).toHaveLength(2);
    expect(options[0]!.why).toMatch(/^Another type: density 7870 against 8500 kg\/m³/);
  });

  it('is not in the database at all: nothing is offered from here, and it says so', () => {
    expect(matchStatedMaterial('AL 6063', FORGING, ELSEWHERE)).toEqual({
      found: 'nowhere',
      material: null,
      reason: '"AL 6063" is not in the database.',
      options: [],
    });
  });
});
