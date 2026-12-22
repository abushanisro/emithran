import { materialFromName, materialStatedInName } from './material-in-name';

import type { StatedCandidate } from './stated-material';

const metal = (
  name: string,
  grade: string,
  materialType: string,
  densityKgM3: number,
  astmStandard: string | null = null,
): StatedCandidate => ({
  id: name,
  material: grade,
  materialGrade: name,
  materialGroup: 'Ferrous & Non-Ferrous',
  materialType,
  densityKgM3,
  astmStandard,
});
const METALS = [
  metal('Aluminum, ANSI 6061', 'Generic Aluminum, ANSI 6061', 'Aluminum', 2700),
  metal('Aluminum, ANSI 7075', 'Generic Aluminum, ANSI 7075', 'Aluminum', 2810),
  metal(
    'Stainless Steel, AISI 316L',
    'Stainless Steel, AISI 316L',
    'Stainless Steel',
    8000,
  ),
  metal(
    'Generic Steel, AISI 4140, Machined',
    'Generic Steel, AISI 4140, Machined',
    'Steel',
    7880,
  ),
  metal('Generic ISO JMB 500-5', 'Generic ISO JMB 500-5', 'Malleable Cast Iron', 7100),
  metal('Generic ASTM Grade 50 GJL', 'Generic ASTM Grade 50 GJL', 'Gray Iron', 7300),
  metal(
    'Generic Ductile Iron, ASTM 60-40-18',
    'Generic Ductile Iron, ASTM 60-40-18',
    'Ductile Iron',
    7200,
  ),
];

describe('the material a CAD part name states', () => {
  it('reads a material word with its designation, however the CAD system wrote it', () => {
    expect(materialStatedInName('100-100000-001-a01_K_ AL ALY_6061-T6')?.stated).toBe(
      'AL 6061-T6',
    );
    expect(
      materialStatedInName('1700000000000_100-100000-001-a01_k__al_aly_6061-t6')?.stated,
    ).toBe('AL 6061-t6');
    expect(
      materialStatedInName('ab1-1000001_01-sleeve__xyz_mk2__single_slit_al6061-t6')
        ?.stated,
    ).toBe('AL 6061-t6');
    expect(materialStatedInName('SHAFT_SS_316L')?.stated).toBe('SS 316L');
    expect(materialStatedInName('PLATE STL 4140')?.stated).toBe('STEEL 4140');
  });

  it('reads nothing from part numbers, thread sizes, lengths or a material word with no designation', () => {
    for (const name of [
      '9000-4EN500_B_ INSERT_THREADED_1_4-20 X .500 LG',
      '100-100000-001-a03_K_ PIN_DOWEL_ .50 DIA X 1.25LG',
      'ABC1-WXYZ-P07-R1',
      'XYZ-100-RP_A_ PIN_LCTR_RND_1IN LG_STL _ACME_',
      '9000-04EN224_A_ INSR_4-40X.224LG_NITRONIC 60',
      'Bracket Holder Left',
    ])
      expect(materialStatedInName(name)).toBeNull();
  });

  it('takes the one database material it names, of the kind its word says', () => {
    expect(
      materialFromName('100-100000-001-a01_K_ AL ALY_6061-T6', METALS)?.material
        .materialGrade,
    ).toBe('Aluminum, ANSI 6061');
    expect(materialFromName('SHAFT_SS_316L', METALS)?.material.materialGrade).toBe(
      'Stainless Steel, AISI 316L',
    );
    expect(
      materialFromName('9000-4EN500_B_ INSERT_THREADED_1_4-20 X .500 LG', METALS),
    ).toBeNull();
    expect(
      materialFromName('100-100000-001-a03_K_ PIN_DOWEL_ .50 DIA X 1.25LG', METALS),
    ).toBeNull();
  });

  it('refuses a material of another kind than its word, and a designation the database does not hold', () => {
    const steelOnly = [metal('Generic Steel 6061', 'Generic Steel 6061', 'Steel', 7850)];
    expect(materialFromName('BRACKET AL 6061', steelOnly)).toBeNull();
    expect(materialFromName('BRACKET AL 2219', METALS)).toBeNull();
  });
});
