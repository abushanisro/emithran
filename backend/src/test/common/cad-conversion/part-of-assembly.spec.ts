import {
  MAIN_PART_VOLUME_SHARE,
  mainPartOf,
  statesAnAssembly,
} from '../../../common/cad-conversion/part-of-assembly';

const part = (
  id: string,
  name: string,
  volume_mm3: number | null,
  quantity_total = 1,
) => ({
  id,
  name,
  file: 'a.stp',
  quantity_total,
  volume_mm3,
  surface_area_mm2: null,
  bounding_box: null,
});

describe('the part a model file is of, when the file is an assembly', () => {
  it('is the part that is nearly all of the file, with the items fitted to it', () => {
    const main = mainPartOf({
      parts: [
        part('0:13', 'HOUSING', 49_240_626),
        part('0:6', 'PIN DOWEL', 4022, 3),
        part('0:14', 'INSERT 1/2-13', 1127, 8),
        part('0:2', 'INSERT 8-32', 141, 38),
      ],
    });
    expect(main).toEqual({
      id: '0:13',
      name: 'HOUSING',
      fitted: [
        { name: 'PIN DOWEL', quantity: 3 },
        { name: 'INSERT 1/2-13', quantity: 8 },
        { name: 'INSERT 8-32', quantity: 38 },
      ],
    });
  });

  it('is not said of one part, of parts of which none is nearly all of the file, or of a part the file holds twice', () => {
    expect(mainPartOf({ parts: [part('0:1', 'BRACKET', 1000)] })).toBeNull();
    expect(
      mainPartOf({ parts: [part('0:1', 'PLATE', 9000), part('0:2', 'RIB', 500, 2)] }),
    ).toBeNull();
    expect(
      mainPartOf({ parts: [part('0:1', 'HALF', 50_000, 2), part('0:2', 'PIN', 10)] }),
    ).toBeNull();
    expect(mainPartOf({ parts: [] })).toBeNull();
  });

  it('takes all but a hundredth of the solid volume, counting every copy of a fitted item', () => {
    expect(MAIN_PART_VOLUME_SHARE).toBe(0.99);
    expect(
      mainPartOf({ parts: [part('0:1', 'BODY', 9900), part('0:2', 'PIN', 10, 10)] })?.id,
    ).toBe('0:1');
    expect(
      mainPartOf({ parts: [part('0:1', 'BODY', 9900), part('0:2', 'PIN', 10, 11)] }),
    ).toBeNull();
  });

  it('lists an item with no solid (a surface body, a specification) as fitted, and never as the part', () => {
    expect(
      mainPartOf({
        parts: [
          part('0:1', 'BODY', 9990),
          part('0:2', 'LABEL', null),
          part('0:3', 'PIN', 5),
        ],
      }),
    ).toEqual({
      id: '0:1',
      name: 'BODY',
      fitted: [
        { name: 'LABEL', quantity: 1 },
        { name: 'PIN', quantity: 1 },
      ],
    });
  });

  it('asks the engine only of a file that states an assembly', () => {
    expect(
      statesAnAssembly(
        Buffer.from("#12=NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','','',#5,#9,$);"),
      ),
    ).toBe(true);
    expect(statesAnAssembly(Buffer.from("#12=MANIFOLD_SOLID_BREP('',#11);"))).toBe(false);
  });
});
