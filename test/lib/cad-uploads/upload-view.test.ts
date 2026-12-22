import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { AssemblyNode, CadUpload } from '@/lib/api/cad-uploads';
import {
  MESH_EXTENSIONS,
  NATIVE_CAD_FORMATS,
  PACKED_ARCHIVES,
  PARASOLID_EXTENSIONS,
  isMesh,
  UPLOAD_CARD_ACCEPT,
  convertedLine,
  isDrawingFile,
  packNameOf,
  sendingOf,
  describeFailure,
  extensionOf,
  isInFlight,
  isPackedArchive,
  isParasolid,
  isReadUpload,
  madeLine,
  nativeCadFormat,
  nativeDrawingFormat,
  rejectedFileMessage,
  summarize,
  visibleRows,
} from '@/lib/cad-uploads/upload-view';

const node = (
  name: string,
  kind: AssemblyNode['kind'],
  quantity = 1,
  children: AssemblyNode[] = [],
): AssemblyNode => ({
  definition: name,
  name,
  kind,
  quantity,
  file: 'a.step',
  children,
});

function withResult(u: CadUpload): NonNullable<CadUpload['result']> {
  if (!u.result) throw new Error('fixture has a result');
  return u.result;
}

const upload = (over: Partial<CadUpload> = {}): CadUpload => ({
  id: 'u1',
  bomId: 'b1',
  fileName: 'pack.zip',
  status: 'done',
  attempts: 1,
  errorCode: null,
  errorDetail: null,
  createdItemIds: ['i1', 'i2'],
  result: {
    skipped: [],
    report: {
      status: 'complete',
      inputs: [{ file: 'a.step', status: 'ok', inside: null }],
      assembly: [],
      parts: [{ id: 'p', name: 'P', quantityTotal: 2 }],
      problems: [],
    },
  },
  ...over,
});

describe('isInFlight', () => {
  it('is true only while the job can still change', () => {
    expect([
      isInFlight('queued'),
      isInFlight('running'),
      isInFlight('done'),
      isInFlight('failed'),
      isInFlight(undefined),
    ]).toEqual([true, true, false, false, false]);
  });
});

describe('describeFailure', () => {
  it('gives a plain sentence per code and appends the recorded detail', () => {
    expect(describeFailure({ errorCode: 'no_step_files', errorDetail: null })).toContain(
      'Export your parts as STEP',
    );
    expect(
      describeFailure({
        errorCode: 'engine_rejected',
        errorDetail: 'x.step: only STEP files are supported',
      }),
    ).toBe('The CAD engine refused these files. x.step: only STEP files are supported');
  });
  it('shows what the zip held as the server recorded it, without repeating itself', () => {
    const detail =
      'The archive holds no STEP files. It holds 9 .pdf. Export your parts as STEP (AP242) and zip those.';
    expect(describeFailure({ errorCode: 'no_step_files', errorDetail: detail })).toBe(
      detail,
    );
  });
  it('shows an archive of archives as the server named it, not as "holds no files"', () => {
    const detail =
      'The archive holds only Pack.rar, and an archive inside an archive is not unpacked. Unpack it and zip the files it holds.';
    expect(describeFailure({ errorCode: 'archive_empty', errorDetail: detail })).toBe(
      detail,
    );
  });
  it('never shows an empty message for an unknown code', () => {
    expect(describeFailure({ errorCode: 'something_new', errorDetail: null })).toBe(
      'Processing failed.',
    );
  });
});

describe('the files that are not read', () => {
  const listed = (file: string, name: string): string[] => {
    const source = readFileSync(resolve(__dirname, '../../../backend/src', file), 'utf8');
    const at = source.indexOf(`const ${name} = /\\.(`);
    if (at < 0) throw new Error(`${name} is not in ${file} as a list of extensions`);
    const from = source.indexOf('(', at) + 1;
    return source.slice(from, source.indexOf(')', from)).split('|').sort();
  };

  it("are the server's own lists: a format the server leaves out is one the page says so of, and no other", () => {
    expect(Object.keys(NATIVE_CAD_FORMATS).sort()).toEqual(
      listed('modules/cad-uploads/check-upload.ts', 'NATIVE_CAD'),
    );
    expect([...PARASOLID_EXTENSIONS].sort()).toEqual(
      listed('modules/cad-uploads/check-upload.ts', 'PARASOLID'),
    );
    for (const extension of PARASOLID_EXTENSIONS)
      expect(NATIVE_CAD_FORMATS[extension]).toBeUndefined();
    expect([...MESH_EXTENSIONS].sort()).toEqual(
      listed('modules/cad-uploads/check-upload.ts', 'STL'),
    );
    for (const extension of MESH_EXTENSIONS)
      expect(NATIVE_CAD_FORMATS[extension]).toBeUndefined();
    expect([...PACKED_ARCHIVES, 'zip'].sort()).toEqual(
      listed('common/archive/expand-archive.ts', 'PACKED_ARCHIVE'),
    );
  });

  it('names the system a native CAD file is from, whatever the case of its name', () => {
    expect(nativeCadFormat('Front Top Cover.x_t')).toBeNull();
    expect(isParasolid('Front Top Cover.X_T')).toBe(true);
    expect(isParasolid('Front Top Cover.step')).toBe(false);
    expect(nativeCadFormat('Bracket.STL')).toBeNull();
    expect(isMesh('Bracket.STL')).toBe(true);
    expect(isMesh('Bracket.step')).toBe(false);
    expect(nativeCadFormat('Pack/Housing.SLDPRT')).toBe('SolidWorks');
    expect(nativeCadFormat('door.CATPart')).toBe('CATIA');
    expect(nativeCadFormat('Back cover.STEP')).toBeNull();
    expect(nativeCadFormat('noextension')).toBeNull();
    expect(extensionOf('parts.tar.GZ')).toBe('gz');
    expect(extensionOf('Plate.drw.1')).toBe('drw');
    expect(extensionOf('Body.PRT.12')).toBe('prt');
    expect(extensionOf('model.step.2')).toBe('2');
    expect(nativeCadFormat('Body.prt.3')).toBe('NX or Creo');
    expect(nativeDrawingFormat('Plate.drw.1')).toBe('Creo');
    expect(nativeDrawingFormat('Top.DWG')).toBe('AutoCAD');
    expect(nativeDrawingFormat('Bracket.pdf')).toBeNull();
    expect(extensionOf('noextension')).toBe('');
    expect(isPackedArchive('parts.7z')).toBe(true);
    expect(isPackedArchive('parts.zip')).toBe(false);
  });
});

describe('rejectedFileMessage', () => {
  it('names an archive it cannot read and says what to upload instead', () => {
    expect(rejectedFileMessage({ name: 'ACME_sheet metal.rar', size: 10 }, 50)).toBe(
      'ACME_sheet metal.rar is a .rar archive, which is not read. Unpack it and upload a .zip of the STEP files.',
    );
    expect(rejectedFileMessage({ name: 'parts.tar.gz', size: 10 }, 50)).toContain(
      'a .gz archive',
    );
  });
  it('sends native CAD to a STEP export, and names the size limit for a file over it', () => {
    expect(rejectedFileMessage({ name: 'Top.SLDASM', size: 10 }, 50)).toBe(
      'Top.SLDASM is a native CAD file. Export it as STEP (AP242) and upload that.',
    );
    expect(rejectedFileMessage({ name: 'big.zip', size: 51 * 1024 * 1024 }, 50)).toBe(
      'big.zip is larger than 50 MB.',
    );
  });
  it('sends a native drawing to a PDF export, a Creo one through its version number too', () => {
    expect(rejectedFileMessage({ name: 'Plate.drw.1', size: 10 }, 50)).toBe(
      'Plate.drw.1 is a native Creo drawing. Export it as PDF and upload that.',
    );
    expect(rejectedFileMessage({ name: 'Top.dwg', size: 10 }, 50)).toBe(
      'Top.dwg is a native AutoCAD drawing. Export it as PDF and upload that.',
    );
    expect(rejectedFileMessage({ name: 'Body.prt.3', size: 10 }, 50)).toBe(
      'Body.prt.3 is a native CAD file. Export it as STEP (AP242) and upload that.',
    );
  });
  it('says what it accepts for anything else', () => {
    expect(rejectedFileMessage({ name: 'notes.txt', size: 10 }, 50)).toBe(
      'notes.txt: upload a .zip of STEP files, or a .step / .stp file (a Parasolid .x_t / .x_b file and an .stl mesh are read too).',
    );
  });
});

describe('summarize', () => {
  it('counts items and distinct parts', () => {
    expect(summarize(upload())).toEqual({
      items: 2,
      distinctParts: 1,
      drawings: 0,
      warnings: [],
    });
  });
  it('warns about unreadable files, files already inside an assembly, skipped files and invalid geometry', () => {
    const u = upload();
    const result = withResult(u);
    result.report.inputs = [
      { file: 'bad.step', status: 'unreadable', inside: null },
      { file: 'box.step', status: 'ok', inside: 'asm.step' },
    ];
    result.skipped = [{ path: 'notes.txt', reason: 'not a STEP file' }];
    result.report.problems = [
      { part: 'p', code: 'invalid_geometry' },
      { part: 'q', code: 'invalid_geometry' },
    ];
    expect(summarize(u).warnings).toEqual([
      'bad.step could not be read and was left out.',
      'box.step is already part of asm.step, so it was not added twice.',
      'notes.txt was skipped (not a STEP file).',
      '2 parts have geometry the CAD engine flags as invalid.',
    ]);
  });
  it('is empty for an upload with no result yet', () => {
    expect(
      summarize(upload({ status: 'queued', result: null, createdItemIds: [] })),
    ).toEqual({ items: 0, distinctParts: 0, drawings: 0, warnings: [] });
  });
  it("counts the pack's drawings that are kept with their parts, and says of each other one why it is with none", () => {
    const u = upload({
      drawings: [
        {
          path: 'Pack/cover.pdf',
          sizeBytes: 1200,
          attached: true,
          pairedWith: 'cover',
          pairedBy: 'same_name',
          bomItemId: 'i1',
          reason: null,
        },
        {
          path: 'Pack/lid rev B.pdf',
          sizeBytes: 900,
          attached: true,
          pairedWith: 'lid',
          pairedBy: 'name_words',
          bomItemId: 'i2',
          reason: null,
        },
        {
          path: 'Pack/shaft.pdf',
          sizeBytes: 700,
          attached: false,
          pairedWith: null,
          pairedBy: null,
          bomItemId: null,
          reason:
            'its name fits 2 parts of the pack equally (Output Shaft, Input Shaft), so it was not given to one of them',
        },
        {
          path: 'Pack/locked.pdf',
          sizeBytes: null,
          attached: false,
          pairedWith: null,
          pairedBy: null,
          bomItemId: null,
          reason: null,
        },
      ],
    });
    const summary = summarize(u);
    expect(summary.drawings).toBe(2);
    expect(summary.warnings).toEqual([
      'Pack/shaft.pdf was not kept with a part (its name fits 2 parts of the pack equally (Output Shaft, Input Shaft), so it was not given to one of them).',
      'Pack/locked.pdf was not kept with a part (no part of the pack shares its name).',
    ]);
  });
});

describe('madeLine', () => {
  it('says what a done upload made, with its drawings when it kept any', () => {
    expect(madeLine({ items: 5, distinctParts: 5, drawings: 0, warnings: [] })).toBe(
      '5 BOM items created from 5 distinct parts',
    );
    expect(madeLine({ items: 5, distinctParts: 5, drawings: 1, warnings: [] })).toBe(
      '5 BOM items created from 5 distinct parts · 1 drawing kept with its part',
    );
    expect(madeLine({ items: 8, distinctParts: 5, drawings: 2, warnings: [] })).toBe(
      '8 BOM items created from 5 distinct parts · 2 drawings kept with their parts',
    );
  });

  it('says only what became of the drawings for a zip of drawings alone, which creates no item', () => {
    expect(madeLine({ items: 0, distinctParts: 0, drawings: 12, warnings: [] })).toBe(
      '12 drawings kept with their parts',
    );
    expect(madeLine({ items: 0, distinctParts: 0, drawings: 1, warnings: [] })).toBe(
      '1 drawing kept with its part',
    );
    expect(madeLine({ items: 0, distinctParts: 0, drawings: 0, warnings: [] })).toBe(
      '0 BOM items created from 0 distinct parts',
    );
  });

  it('reads a finished zip of drawings alone like any other: an empty report, and its drawings', () => {
    const drawing = (path: string, attached: boolean, reason: string | null) => ({
      path,
      sizeBytes: 10,
      attached,
      pairedWith: attached ? 'Bracket' : null,
      pairedBy: attached ? ('same_name' as const) : null,
      bomItemId: attached ? 'item-1' : null,
      reason,
    });
    const done = upload({
      createdItemIds: [],
      result: {
        report: { status: 'complete', inputs: [], assembly: [], parts: [], problems: [] },
        skipped: [],
        items: [],
        drawingsOnly: true,
        attachedDrawings: [{ path: 'bracket.pdf', part: 'Bracket', itemIds: ['item-1'] }],
        unattachedDrawings: [
          { path: 'cap.pdf', reason: 'no part of the BOM shares its name' },
        ],
      },
      drawings: [
        drawing('bracket.pdf', true, null),
        drawing('cap.pdf', false, 'no part of the BOM shares its name'),
      ],
    });
    const summary = summarize(done);
    expect(summary).toEqual({
      items: 0,
      distinctParts: 0,
      drawings: 1,
      warnings: [
        'cap.pdf was not kept with a part (no part of the BOM shares its name).',
      ],
    });
    expect(madeLine(summary)).toBe('1 drawing kept with its part');
    expect(visibleRows(done.result?.report.assembly ?? [], new Set())).toEqual([]);
  });
});

describe('visibleRows', () => {
  const tree = [
    node('Top', 'assembly', 1, [
      node('Sub', 'assembly', 2, [node('Box', 'part', 2)]),
      node('Cyl', 'part'),
    ]),
  ];
  it('lists the whole tree with depth and quantity', () => {
    expect(
      visibleRows(tree, new Set()).map((r) => [r.key, r.depth, r.name, r.quantity]),
    ).toEqual([
      ['0', 0, 'Top', 1],
      ['0.0', 1, 'Sub', 2],
      ['0.0.0', 2, 'Box', 2],
      ['0.1', 1, 'Cyl', 1],
    ]);
  });
  it('hides the children of a collapsed node but keeps the node', () => {
    expect(visibleRows(tree, new Set(['0.0'])).map((r) => r.name)).toEqual([
      'Top',
      'Sub',
      'Cyl',
    ]);
    expect(visibleRows(tree, new Set(['0'])).map((r) => r.name)).toEqual(['Top']);
  });
});

describe('a file converted to STEP on the way in', () => {
  const made = {
    path: 'Plastic Components/Front Top Cover.x_t',
    from: 'parasolid' as const,
    writtenBy: 'SOLIDWORKS 2021-2021301',
    faces: 595,
    maxToleranceMm: 0.06218,
    sourceToleranceMm: 0.06218,
    filletsApproximated: 0,
  };

  it('is said with where its model came from and how exactly it was built', () => {
    expect(convertedLine(made)).toBe(
      'Plastic Components/Front Top Cover.x_t was converted from Parasolid (SOLIDWORKS 2021): 595 faces, within 0.062 mm.',
    );
    expect(
      convertedLine({
        ...made,
        path: 'Button LH.x_t',
        faces: 70,
        maxToleranceMm: 0.02626,
        filletsApproximated: 2,
      }),
    ).toBe(
      'Button LH.x_t was converted from Parasolid (SOLIDWORKS 2021): 70 faces, within 0.026 mm, 2 fillets approximated.',
    );
    expect(
      convertedLine({ ...made, writtenBy: '', faces: null, maxToleranceMm: null }),
    ).toBe('Plastic Components/Front Top Cover.x_t was converted from Parasolid.');
  });

  it('is among the things the person is told of a finished upload, after what was skipped', () => {
    const result = {
      ...withResult(upload()),
      skipped: [{ path: 'drawing.pdf', reason: 'not a STEP file' }],
      converted: [made],
    };
    expect(summarize(upload({ result })).warnings).toEqual([
      'drawing.pdf was skipped (not a STEP file).',
      'Plastic Components/Front Top Cover.x_t was converted from Parasolid (SOLIDWORKS 2021): 595 faces, within 0.062 mm.',
    ]);
    expect(
      describeFailure({
        errorCode: 'parasolid_not_converted',
        errorDetail:
          'gear.x_t could not be converted from Parasolid: The file holds a sheet body.',
      }),
    ).toBe(
      'The Parasolid file could not be converted to a solid. gear.x_t could not be converted from Parasolid: The file holds a sheet body.',
    );
  });
});

describe('an STL mesh rebuilt as a solid on the way in', () => {
  const made = {
    path: 'brackets/bracket.stl',
    from: 'stl' as const,
    writtenBy: '',
    faces: 43,
    maxToleranceMm: 0.0182,
    sourceToleranceMm: null,
    filletsApproximated: 0,
    mesh: {
      triangles: 1760,
      unit: 'mm',
      exactFaces: 41,
      freeFormFaces: 2,
      piecesLeftFlat: 0,
      volumeMm3: 15209.03,
      meshVolumeMm3: 15208.89,
    },
  };

  it('is said with what the mesh held, the unit its numbers were read as, and the faces found', () => {
    expect(convertedLine(made)).toBe(
      'brackets/bracket.stl was rebuilt from its STL mesh (1,760 triangles, read as millimetres): 43 faces, 2 of them free-form.',
    );
    expect(
      convertedLine({
        ...made,
        faces: 1,
        mesh: { ...made.mesh, triangles: 1, freeFormFaces: 0 },
      }),
    ).toBe(
      'brackets/bracket.stl was rebuilt from its STL mesh (1 triangle, read as millimetres): 1 face.',
    );
    expect(
      convertedLine({ ...made, mesh: { ...made.mesh, unit: 'in', freeFormFaces: 0 } }),
    ).toBe(
      'brackets/bracket.stl was rebuilt from its STL mesh (1,760 triangles, read as inches): 43 faces.',
    );
    expect(convertedLine({ ...made, mesh: { ...made.mesh, piecesLeftFlat: 121 } })).toBe(
      'brackets/bracket.stl was rebuilt from its STL mesh (1,760 triangles, read as millimetres): 43 faces, 2 of them free-form. ' +
        '121 small pieces of curved faces could not be rebuilt and stayed flat: check the features found there.',
    );
    expect(
      convertedLine({ ...made, faces: null, mesh: { ...made.mesh, triangles: null } }),
    ).toBe('brackets/bracket.stl was rebuilt from its STL mesh (read as millimetres).');
  });

  it('is told of a finished upload, and a mesh that was not rebuilt is told with the reason', () => {
    const result = {
      ...withResult(upload()),
      skipped: [
        {
          path: 'scan.stl',
          reason:
            'an STL mesh that could not be converted: The mesh is not a closed skin.',
        },
      ],
      converted: [made],
    };
    expect(summarize(upload({ result })).warnings).toEqual([
      'scan.stl was skipped (an STL mesh that could not be converted: The mesh is not a closed skin.).',
      'brackets/bracket.stl was rebuilt from its STL mesh (1,760 triangles, read as millimetres): 43 faces, 2 of them free-form.',
    ]);
    expect(
      describeFailure({
        errorCode: 'stl_not_converted',
        errorDetail:
          'scan.stl could not be converted from STL: The mesh is a free-form shape.',
      }),
    ).toBe(
      'The STL mesh could not be rebuilt as a solid. scan.stl could not be converted from STL: The mesh is a free-form shape.',
    );
    expect(describeFailure({ errorCode: 'stl_no_reader', errorDetail: null })).toBe(
      'This installation cannot read STL meshes yet.',
    );
  });
});

describe("the upload card's file chooser", () => {
  it('offers native CAD files and other archives so they are not greyed out, and sends only what the import reads', () => {
    const offered = Object.values(UPLOAD_CARD_ACCEPT).flat();
    for (const extension of [
      '.zip',
      '.step',
      '.stp',
      '.x_t',
      '.x_b',
      '.stl',
      '.sldprt',
      '.catpart',
      '.rar',
      '.7z',
    ])
      expect(offered).toContain(extension);
    expect(
      ['a.zip', 'B.STEP', 'c.stp', 'Back cover.x_t', 'BRACKET.X_B', 'bracket.STL'].map(
        isReadUpload,
      ),
    ).toEqual([true, true, true, true, true, true]);
    expect(['Housing.sldprt', 'pack.rar', 'notes.pdf'].map(isReadUpload)).toEqual([
      false,
      false,
      false,
    ]);
    expect(rejectedFileMessage({ name: 'Housing.sldprt', size: 10 }, 100)).toBe(
      'Housing.sldprt is a native CAD file. Export it as STEP (AP242) and upload that.',
    );
    expect(
      rejectedFileMessage({ name: 'Back cover.x_t', size: 101 * 1024 * 1024 }, 100),
    ).toBe('Back cover.x_t is larger than 100 MB.');
  });
});

describe('a done upload with a part created without its model', () => {
  it('names the part and why among the warnings', () => {
    const upload = {
      status: 'done',
      createdItemIds: ['a', 'b'],
      result: {
        report: { parts: [], inputs: [], problems: [] },
        skipped: [],
        withoutModel: [
          {
            definition: '0:2',
            name: 'Front cover',
            reason:
              'Its own 3D model is too large to keep (over 50 MB), so Front cover was created without one.',
          },
        ],
      },
    };
    expect(summarize(upload as never).warnings).toEqual([
      'Its own 3D model is too large to keep (over 50 MB), so Front cover was created without one.',
    ]);
  });
});

describe('drawings dropped on the upload card', () => {
  const f = (name: string) => ({ name });

  it('are offered and told from models by their kind', () => {
    const offered = Object.values(UPLOAD_CARD_ACCEPT).flat();
    for (const extension of ['.pdf', '.png', '.jpg', '.jpeg'])
      expect(offered).toContain(extension);
    expect(
      ['spec.PDF', 'a.png', 'b.JPG', 'c.jpeg', 'd.step', 'e.zip'].map(isDrawingFile),
    ).toEqual([true, true, true, true, false, false]);
  });

  it('go in one zip with the loose models dropped beside them, so each is paired by name; a zip goes as it is', () => {
    const [bracket, sheet, coating, pack] = [
      f('Bracket.step'),
      f('Bracket.pdf'),
      f('Coating spec.pdf'),
      f('rest.zip'),
    ];
    expect(sendingOf([bracket, sheet, coating, pack])).toEqual({
      packed: [bracket, sheet, coating],
      alone: [pack],
    });
    expect(sendingOf([sheet, coating])).toEqual({ packed: [sheet, coating], alone: [] });
  });

  it('change nothing in a drop without one: every file is sent on its own', () => {
    const files = [f('a.step'), f('b.x_t'), f('c.zip')];
    expect(sendingOf(files)).toEqual({ packed: [], alone: files });
  });

  it('name the zip after what it holds', () => {
    expect(packNameOf([f('Bracket.step'), f('Bracket.pdf')])).toBe(
      'Bracket with drawings.zip',
    );
    expect(packNameOf([f('a.pdf')])).toBe('1 drawing.zip');
    expect(packNameOf([f('a.pdf'), f('b.png')])).toBe('2 drawings.zip');
    expect(packNameOf([f('a.step'), f('b.step'), f('a.pdf')])).toBe(
      '2 models and 1 drawing.zip',
    );
  });
});
