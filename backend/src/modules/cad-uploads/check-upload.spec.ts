import { MAX_CAD_FILE_BYTES } from '../../common/upload-limits';

import {
  checkUpload,
  convertibleFormatOf,
  drawingsBeforePartsMessage,
  isParasolidName,
  looksLikeParasolid,
  looksLikeStl,
  noStepFilesMessage,
  skipReason,
} from './check-upload';

const STEP = Buffer.from('ISO-10303-21;\nHEADER;');
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(30)]);

describe('checkUpload', () => {
  it('accepts a zip and a STEP file by their content', () => {
    expect(checkUpload('pack.ZIP', ZIP)).toEqual({ ok: true, kind: 'zip' });
    expect(checkUpload('part.stp', STEP)).toEqual({ ok: true, kind: 'step' });
    expect(checkUpload('part.step', Buffer.concat([Buffer.from('﻿  \n'), STEP]))).toEqual(
      { ok: true, kind: 'step' },
    );
  });

  it('refuses a name that lies about its content', () => {
    expect(checkUpload('part.step', Buffer.from('<html>'))).toMatchObject({
      ok: false,
      code: 'not_a_step',
    });
    expect(checkUpload('pack.zip', Buffer.from('not a zip at all'))).toMatchObject({
      ok: false,
      code: 'not_a_zip',
    });
  });

  it('accepts a Parasolid file, text or binary, by its content: the CAD engine converts it to STEP', () => {
    const text = Buffer.from(
      '**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz**************************\n**PARASOLID !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~0123456789**\n**PART1;\nAPPL=SOLIDWORKS 2021;\n',
    );
    const binary = Buffer.from(
      'PS\x00\x00\x00?: TRANSMIT FILE (deltas) created by modeller version 3201255',
      'latin1',
    );
    expect(checkUpload('Front Top Cover.x_t', text)).toEqual({
      ok: true,
      kind: 'parasolid',
    });
    expect(checkUpload('BRACKET.X_B', binary)).toEqual({ ok: true, kind: 'parasolid' });
    expect(looksLikeParasolid(STEP)).toBe(false);
    expect(isParasolidName('a/b/Cover.x_t')).toBe(true);
    expect(isParasolidName('Cover.step')).toBe(false);
  });

  it('refuses a file named Parasolid that is not one inside', () => {
    expect(checkUpload('part.x_t', STEP)).toEqual({
      ok: false,
      code: 'not_parasolid',
      message: 'part.x_t is not a Parasolid file.',
    });
    expect(checkUpload('part.x_b', Buffer.from('PS and nothing more'))).toMatchObject({
      ok: false,
      code: 'not_parasolid',
    });
  });

  it('accepts an STL mesh, binary or text, by its content: the CAD engine rebuilds its solid and converts it to STEP', () => {
    const binary = Buffer.concat([
      Buffer.from('solid exported by a CAD system'.padEnd(80, ' ')),
      Buffer.from([2, 0, 0, 0]),
      Buffer.alloc(100),
    ]);
    const text = Buffer.from(
      'solid bracket\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n      vertex 1 0 0\n      vertex 0 1 0\n    endloop\n  endfacet\nendsolid bracket\n',
    );
    expect(checkUpload('Bracket.STL', binary)).toEqual({ ok: true, kind: 'stl' });
    expect(checkUpload('bracket.stl', text)).toEqual({ ok: true, kind: 'stl' });
    expect(looksLikeStl(STEP)).toBe(false);
    expect(convertibleFormatOf('a/b/Bracket.STL')).toBe('stl');
    expect(
      ['gear.x_t', 'gear.X_B', 'gear.stl', 'gear.step', 'gear.sldprt'].map(
        convertibleFormatOf,
      ),
    ).toEqual(['parasolid', 'parasolid', 'stl', null, null]);
  });

  it('refuses a file named STL that is not one inside', () => {
    expect(checkUpload('part.stl', STEP)).toEqual({
      ok: false,
      code: 'not_stl',
      message: 'part.stl is not an STL file.',
    });
    expect(
      checkUpload(
        'part.stl',
        Buffer.concat([Buffer.alloc(80), Buffer.from([9, 0, 0, 0]), Buffer.alloc(100)]),
      ),
    ).toMatchObject({ ok: false, code: 'not_stl' });
  });

  it('tells the user to export native CAD as STEP', () => {
    expect(checkUpload('Gearbox.SLDASM', STEP)).toMatchObject({
      ok: false,
      code: 'native_cad_not_supported',
      message: expect.stringContaining('STEP'),
    });
  });

  it('accepts a file exactly at the upload limit and refuses one a byte over (the free tier cap, from MAX_UPLOAD_MB)', () => {
    const header = Buffer.from('ISO-10303-21;');
    const atLimit = Buffer.concat([
      header,
      Buffer.alloc(MAX_CAD_FILE_BYTES - header.length),
    ]);
    expect(checkUpload('big.step', atLimit)).toEqual({ ok: true, kind: 'step' });
    expect(
      checkUpload('big.step', Buffer.concat([atLimit, Buffer.alloc(1)])),
    ).toMatchObject({ ok: false, code: 'file_too_large' });
  });

  it('refuses empty and unknown files', () => {
    expect(checkUpload('a.step', Buffer.alloc(0))).toMatchObject({
      ok: false,
      code: 'empty_file',
    });
    expect(checkUpload('notes.txt', STEP)).toMatchObject({
      ok: false,
      code: 'unsupported_type',
    });
  });

  it('names an archive it cannot read and says what to upload instead', () => {
    expect(
      checkUpload('ACME_sheet metal.rar', Buffer.from('Rar!\x1a\x07\x01\x00')),
    ).toEqual({
      ok: false,
      code: 'unsupported_type',
      message:
        'ACME_sheet metal.rar is a .rar archive, which is not read. Unpack it and upload a .zip of the STEP files.',
    });
    expect(checkUpload('parts.7z', STEP)).toMatchObject({
      ok: false,
      code: 'unsupported_type',
      message: expect.stringContaining('a .7z archive'),
    });
  });
});

describe('noStepFilesMessage', () => {
  const advice = 'Export your parts as STEP (AP242) and zip those.';

  it('names the kinds of file the zip does hold, most common first', () => {
    expect(noStepFilesMessage(['P/P01.pdf', 'P/P02.PDF', 'P/readme.txt'])).toBe(
      `The archive holds no STEP files. It holds 2 .pdf, 1 .txt. ${advice}`,
    );
  });

  it('shows native CAD by its extension, so the user sees why it was not read', () => {
    expect(noStepFilesMessage(['a/Top.SLDASM', 'a/Bolt.sldprt'])).toBe(
      `The archive holds no STEP files. It holds 1 .sldasm, 1 .sldprt. ${advice}`,
    );
  });

  it('says only what is certain when nothing else was found', () => {
    expect(noStepFilesMessage([])).toBe(`The archive holds no STEP files. ${advice}`);
  });

  it('names the archive inside the zip to unpack, since the parts are most likely in it', () => {
    expect(noStepFilesMessage([], ['ACME_sheet metal.rar/ACME_sheet metal.rar'])).toBe(
      'The archive holds no STEP files. It holds 1 .rar. An archive inside a zip is not unpacked: unpack ACME_sheet metal.rar and zip the STEP files it holds.',
    );
    expect(
      noStepFilesMessage(['P/readme.pdf'], ['P/a.zip', 'P/b.7z', 'P/c.rar', 'P/d.rar']),
    ).toBe(
      'The archive holds no STEP files. It holds 2 .rar, 1 .7z, 1 .pdf, 1 .zip. An archive inside a zip is not unpacked: unpack a.zip, b.7z, c.rar and 1 more and zip the STEP files they hold.',
    );
  });
});

describe('drawingsBeforePartsMessage', () => {
  const advice =
    'Drawings sent on their own are attached to the parts already in the BOM, and this BOM has no part yet, so there is nothing to attach them to. Import the 3D models first, then send this zip again.';

  it('says what the zip holds, that its drawings have no part to go to, and which zip to send first', () => {
    expect(
      drawingsBeforePartsMessage(['D/bracket.pdf', 'D/cover.PDF', 'D/photo.png']),
    ).toBe(`The archive holds no STEP files. It holds 2 .pdf, 1 .png. ${advice}`);
  });

  it('still names an archive inside the zip, where the models may be', () => {
    expect(drawingsBeforePartsMessage(['D/bracket.pdf'], ['D/models.zip'])).toBe(
      `The archive holds no STEP files. It holds 1 .pdf, 1 .zip. ${advice} An archive inside a zip is not unpacked: unpack models.zip and zip the STEP files it holds.`,
    );
  });
});

describe('skipReason', () => {
  it('names a native CAD format and says to export it as STEP', () => {
    expect(skipReason('Pack/Housing.SLDPRT')).toBe(
      'a native CAD file (.sldprt), not read: export it as STEP (AP242) and upload that',
    );
    expect(skipReason('Pack/Rotor.CATPart')).toBe(
      'a native CAD file (.catpart), not read: export it as STEP (AP242) and upload that',
    );
  });

  it('keeps the plain reason for a drawing or a note', () => {
    expect(skipReason('Drawings/P01.pdf')).toBe('not a STEP file');
    expect(skipReason('readme.txt')).toBe('not a STEP file');
  });
});
