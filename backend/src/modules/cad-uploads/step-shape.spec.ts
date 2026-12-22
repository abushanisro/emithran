import { readFileSync } from 'fs';
import { join } from 'path';

import { stepHoldsNoShape } from './step-shape';

const FIXTURES = join(__dirname, '../../../test/fixtures/cad');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

const NAME_ONLY = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Open CASCADE Model'),'2;1');
FILE_NAME('spec','2026-12-09T00:00:00',('Author'),('Open CASCADE'),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
#1 = PRODUCT('ANODIZE COATING FOR','ANODIZE COATING FOR','',(#2));
#3 = SHAPE_REPRESENTATION('',(#4),#5);
#4 = AXIS2_PLACEMENT_3D('',#6,#7,#8);
ENDSEC;
END-ISO-10303-21;
`;

describe('stepHoldsNoShape', () => {
  it('is true for a STEP whose product is a placement and nothing else (a specification listed by name)', () => {
    expect(stepHoldsNoShape(NAME_ONLY)).toBe(true);
  });

  it('is false for every real part: a solid, a part written as bodies, an assembly holding one', () => {
    for (const name of [
      'plate.step',
      'pin.step',
      'nested-assembly.step',
      'frame-as-bodies.step',
      'assembly-with-spec.step',
    ]) {
      expect([name, stepHoldsNoShape(fixture(name))]).toEqual([name, false]);
    }
  });

  it('counts a shape written inside a complex instance, or as a mesh', () => {
    expect(
      stepHoldsNoShape(
        NAME_ONLY.replace(
          'ENDSEC;\nEND',
          "#9 = ( GEOMETRIC_REPRESENTATION_ITEM() MANIFOLD_SOLID_BREP('',#10) REPRESENTATION_ITEM('') );\nENDSEC;\nEND",
        ),
      ),
    ).toBe(false);
    expect(
      stepHoldsNoShape(
        NAME_ONLY.replace(
          'ENDSEC;\nEND',
          "#9 = TRIANGULATED_FACE('',#10,3,(),$,(),());\nENDSEC;\nEND",
        ),
      ),
    ).toBe(false);
  });

  it('says nothing about a file that is not STEP text (an STL, a broken upload): never taken for a specification', () => {
    expect(stepHoldsNoShape('solid part\nfacet normal 0 0 1\nendsolid')).toBe(false);
    expect(stepHoldsNoShape('')).toBe(false);
  });
});
