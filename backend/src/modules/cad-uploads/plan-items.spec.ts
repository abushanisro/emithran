import { BOMItemType } from '../bom-items/dto/bom-items.dto';

import {
  parseAssemblyReport,
  type AssemblyNode,
  type AssemblyReport,
} from './assembly-report';
import { packName, planItems, withPackRoot } from './plan-items';

const node = (
  definition: string,
  name: string,
  kind: AssemblyNode['kind'],
  quantity = 1,
  children: AssemblyNode[] = [],
  file = 'asm.step',
): AssemblyNode => ({ definition, name, kind, quantity, file, children });

const report = (assembly: AssemblyNode[]): AssemblyReport => ({
  schema_version: 1,
  units: 'mm',
  status: 'complete',
  inputs: [],
  problems: [],
  assembly,
  parts: [],
});

describe('planItems', () => {
  it('turns the tree into one BOM line per node, parents first, with the right type and quantity', () => {
    const tree = node('0:1', 'Top', 'assembly', 1, [
      node('0:2', 'Sub', 'assembly', 2, [node('0:3', 'Box', 'part', 2)]),
      node('0:4', 'Cyl', 'part', 1),
    ]);
    const items = planItems(report([tree]), 'ab12');
    expect(
      items.map((i) => [i.key, i.parentKey, i.name, i.itemType, i.quantity]),
    ).toEqual([
      ['0', null, 'Top', BOMItemType.ASSEMBLY, 1],
      ['0.0', '0', 'Sub', BOMItemType.SUB_ASSEMBLY, 2],
      ['0.0.0', '0.0', 'Box', BOMItemType.CHILD_PART, 2],
      ['0.1', '0', 'Cyl', BOMItemType.CHILD_PART, 1],
    ]);
  });

  it('keeps where each instance of a part sits in its parent', () => {
    const placements = [
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0],
      [1, 0, 0, 0, 1, 0, 0, 0, 1, -10, 0, 0],
    ];
    const tree = node('0:1', 'Top', 'assembly', 1, [
      { ...node('0:2', 'Insert', 'part', 2), placements },
      node('0:3', 'Liner', 'part', 1),
    ]);
    const items = planItems(report([tree]), 'ab12');
    expect(items.find((i) => i.name === 'Insert')?.placements).toEqual(placements);
    expect(items.find((i) => i.name === 'Liner')?.placements).toBeNull();
  });

  it('makes a product listed with no shape a specification line under its assembly: no file, no part, no measurement', () => {
    const spec = node('0:5', 'ANODIZE COATING FOR', 'specification', 1, [], 'liner.step');
    const lone = node('1:1', 'REQUIREMENTS', 'specification', 1, [], 'requirements.step');
    const items = planItems(
      report([
        node(
          '0:1',
          'Liner',
          'assembly',
          1,
          [node('0:2', 'Body', 'part', 1, [], 'liner.step'), spec],
          'liner.step',
        ),
        lone,
      ]),
      't',
    );
    const line = items.find((i) => i.name === 'ANODIZE COATING FOR')!;
    expect([
      line.itemType,
      line.parentKey,
      line.quantity,
      line.ownFile,
      line.definition,
      line.measured,
    ]).toEqual([BOMItemType.SPECIFICATION, '0', 1, null, null, null]);
    expect(items.find((i) => i.name === 'REQUIREMENTS')).toMatchObject({
      itemType: BOMItemType.SPECIFICATION,
      ownFile: null,
      definition: null,
    });
  });

  it('gives every line a distinct part number, whatever the names', () => {
    const bolts = [
      node('a', 'Bolt', 'part'),
      node('b', 'Bolt', 'part'),
      node('c', '###', 'part'),
    ];
    const items = planItems(report([node('0:1', 'Top', 'assembly', 1, bolts)]), 'ab12');
    expect(new Set(items.map((i) => i.partNumber)).size).toBe(4);
    expect(items[3]!.partNumber).toBe('PART-ab12-4');
  });

  it('attaches a file only to a part whose own file is that single part', () => {
    const inFile = node('0:3', 'Box', 'part', 1, [], 'assembly.step');
    const loose = node('1:1', 'Washer', 'part', 1, [], 'washer.step');
    const items = planItems(
      report([node('0:1', 'Top', 'assembly', 1, [inFile], 'assembly.step'), loose]),
      't',
    );
    expect(Object.fromEntries(items.map((i) => [i.name, i.ownFile]))).toEqual({
      Top: null,
      Box: null,
      washer: 'washer.step',
    });
  });

  it("names a part that is a whole file after the file, not after the CAD tool's product name", () => {
    const items = planItems(
      report([
        node(
          '0:1',
          'Chamfer',
          'part',
          1,
          [],
          'SAMPLE_2/2.doorModule/exports/2_6_sampleDoor_B.step',
        ),
      ]),
      't',
    );
    expect(items.map((i) => i.name)).toEqual(['2_6_sampleDoor_B']);
  });

  it('keeps the product name of a part inside an assembly file', () => {
    const items = planItems(
      report([
        node('0:1', 'Top', 'assembly', 1, [
          node('0:2', 'Body', 'part'),
          node('0:3', 'Lid', 'part'),
        ]),
      ]),
      't',
    );
    expect(items.map((i) => i.name)).toEqual(['Top', 'Body', 'Lid']);
  });

  it('plans a lone part file as one top-level part', () => {
    const items = planItems(
      report([node('0:1', 'Gear', 'part', 1, [], 'gear.step')]),
      't',
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      parentKey: null,
      itemType: BOMItemType.CHILD_PART,
      ownFile: 'gear.step',
    });
  });
});

describe('planItems file wrappers', () => {
  const wrapper = (child: AssemblyNode, name = 'piston', file = 'a/piston.step') =>
    node('0:1', name, 'assembly', 1, [child], file);

  it('stands the part of an assembly named after its file on its own, as that file', () => {
    const items = planItems(
      report([wrapper(node('0:2', 'Body', 'part', 1, [], 'a/piston.step'))]),
      't',
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      name: 'piston',
      parentKey: null,
      itemType: BOMItemType.CHILD_PART,
      ownFile: 'a/piston.step',
      definition: '0:2',
    });
  });

  it('keeps an assembly that holds one part under any other name', () => {
    const items = planItems(
      report([
        wrapper(node('0:2', 'Body', 'part', 1, [], 'a/piston.step'), 'Piston assembly'),
      ]),
      't',
    );
    expect(items.map((i) => [i.name, i.itemType])).toEqual([
      ['Piston assembly', BOMItemType.ASSEMBLY],
      ['Body', BOMItemType.CHILD_PART],
    ]);
  });

  it('keeps an assembly named after its file when its one part is there more than once', () => {
    const twice = planItems(
      report([wrapper(node('0:2', 'Body', 'part', 2, [], 'a/piston.step'))]),
      't',
    );
    expect(twice.map((i) => i.itemType)).toEqual([
      BOMItemType.ASSEMBLY,
      BOMItemType.CHILD_PART,
    ]);
  });

  it('keeps the product names when a file holds several parts, so they cannot all take the file name', () => {
    const items = planItems(
      report([
        node('0:1', 'Gear', 'part', 1, [], 'a/gears.step'),
        node('0:2', 'Shaft', 'part', 1, [], 'a/gears.step'),
      ]),
      't',
    );
    expect(items.map((i) => i.name)).toEqual(['Gear', 'Shaft']);
  });
});

describe('planItems measurements', () => {
  it('carries what the engine measured onto the part, and nothing invented when it could not', () => {
    const r = report([
      node('0:1', 'Top', 'assembly', 1, [
        node('0:2', 'Box', 'part'),
        node('0:3', 'Odd', 'part'),
      ]),
    ]);
    r.parts = [
      {
        id: '0:2',
        name: 'Box',
        file: 'asm.step',
        quantity_total: 1,
        volume_mm3: 6000,
        surface_area_mm2: 2200,
        bounding_box: { length: 30, width: 20, height: 10, diagonal: 37 },
      },
      {
        id: '0:3',
        name: 'Odd',
        file: 'asm.step',
        quantity_total: 1,
        volume_mm3: null,
        surface_area_mm2: null,
        bounding_box: null,
      },
    ];
    const byName = Object.fromEntries(planItems(r, 't').map((i) => [i.name, i.measured]));
    expect(byName).toEqual({
      Top: null,
      Box: {
        volume: 6000,
        surfaceArea: 2200,
        maxLength: 30,
        maxWidth: 20,
        maxHeight: 10,
      },
      Odd: null,
    });
  });
});

describe('parseAssemblyReport', () => {
  it('accepts a report that follows the contract and rejects one that does not', () => {
    const ok = report([node('0:1', 'Gear', 'part', 1, [], 'gear.step')]);
    expect(parseAssemblyReport(ok)).toEqual(ok);
    expect(() => parseAssemblyReport({ ...ok, schema_version: 2 })).toThrow(
      /outside its assembly contract/,
    );
    expect(() =>
      parseAssemblyReport({ ...ok, assembly: [{ ...ok.assembly[0], quantity: 0 }] }),
    ).toThrow(/outside its assembly contract/);
  });

  it('matches the canonical schema in cad-engine (run npm run cad:sync-contract when this fails)', () => {
    const { render, out } = require('../../../scripts/sync-cad-contract.js');
    expect(require('fs').readFileSync(out, 'utf8')).toBe(render());
  });
});

describe('withPackRoot', () => {
  const loose = (name: string) => node(name, name, 'part', 1, [], `${name}.step`);
  const inFolder = (folder: string, name: string) =>
    node(name, name, 'part', 1, [], `${folder}/exports/${name}.step`);

  it('hangs a pack of loose parts from one main assembly named after the upload', () => {
    const packed = withPackRoot(report([loose('Gear'), loose('Shaft')]), 'liner.zip');
    expect(packed.assembly).toHaveLength(1);
    const items = planItems(packed, 'ab12');
    expect(items.map((i) => [i.key, i.parentKey, i.name, i.itemType])).toEqual([
      ['0', null, 'liner', BOMItemType.ASSEMBLY],
      ['0.0', '0', 'Gear', BOMItemType.CHILD_PART],
      ['0.1', '0', 'Shaft', BOMItemType.CHILD_PART],
    ]);
  });

  it('makes a sub-assembly of each folder when the zip keeps all its parts in folders', () => {
    const packed = withPackRoot(
      report([
        inFolder('1.build', 'Gear'),
        inFolder('2.chamber', 'Wall'),
        inFolder('1.build', 'Shaft'),
      ]),
      'asm.zip',
    );
    expect(
      planItems(packed, 't').map((i) => [i.key, i.parentKey, i.name, i.itemType]),
    ).toEqual([
      ['0', null, 'asm', BOMItemType.ASSEMBLY],
      ['0.0', '0', '1.build', BOMItemType.SUB_ASSEMBLY],
      ['0.0.0', '0.0', 'Gear', BOMItemType.CHILD_PART],
      ['0.0.1', '0.0', 'Shaft', BOMItemType.CHILD_PART],
      ['0.1', '0', '2.chamber', BOMItemType.SUB_ASSEMBLY],
      ['0.1.0', '0.1', 'Wall', BOMItemType.CHILD_PART],
    ]);
  });

  it('keeps parts flat when only one folder, or some parts at the top, would make the grouping a guess', () => {
    const names = (r: AssemblyReport) =>
      planItems(withPackRoot(r, 'asm.zip'), 't').map((i) => i.name);
    expect(
      names(report([inFolder('1.build', 'Gear'), inFolder('1.build', 'Shaft')])),
    ).toEqual(['asm', 'Gear', 'Shaft']);
    expect(names(report([inFolder('1.build', 'Gear'), loose('Nut')]))).toEqual([
      'asm',
      'Gear',
      'Nut',
    ]);
  });

  it('still gives each loose part its own file, and an assembly beside them keeps its sub-assemblies', () => {
    const asm = node(
      '0:1',
      'Top',
      'assembly',
      1,
      [
        node(
          '0:2',
          'Sub',
          'assembly',
          1,
          [node('0:3', 'Box', 'part', 2, [], 'top.step')],
          'top.step',
        ),
      ],
      'top.step',
    );
    const items = planItems(
      withPackRoot(report([asm, loose('Washer')]), 'pack.zip'),
      't',
    );
    expect(
      Object.fromEntries(items.map((i) => [i.name, [i.itemType, i.ownFile]])),
    ).toEqual({
      pack: [BOMItemType.ASSEMBLY, null],
      Top: [BOMItemType.SUB_ASSEMBLY, null],
      Sub: [BOMItemType.SUB_ASSEMBLY, null],
      Box: [BOMItemType.CHILD_PART, null],
      Washer: [BOMItemType.CHILD_PART, 'Washer.step'],
    });
  });

  it('leaves one top-level node as reported: a real assembly stays the main assembly, a single part stays a part', () => {
    const asm = report([node('0:1', 'Top', 'assembly', 1, [], 'top.step')]);
    expect(withPackRoot(asm, 'x.zip')).toBe(asm);
    const part = report([loose('Gear')]);
    expect(withPackRoot(part, 'gear.step')).toBe(part);
  });

  it('is idempotent, so a stored report that was already packed is not packed twice', () => {
    const once = withPackRoot(report([loose('A'), loose('B')]), 'p.zip');
    expect(withPackRoot(once, 'p.zip')).toBe(once);
  });

  it('names the assembly from the file name, never empty', () => {
    expect(packName('Sample Pack P2.ZIP')).toBe('Sample Pack P2');
    expect(packName('.zip')).toBe('Uploaded assembly');
  });
});
