import { describe, expect, it } from 'vitest';

import {
  BOARD_SET_ACCEPT,
  describeRejection,
  isBoardSetFile,
} from '@/lib/features/board-files';

describe('a board set in the BOM item dialog', () => {
  it('takes the layers, drill data, tables and a .zip of them, and nothing else', () => {
    expect(
      [
        'board.GTL',
        'board.gko',
        'board.TXT',
        'Pick Place.csv',
        'bom.xlsx',
        'set.zip',
      ].every(isBoardSetFile),
    ).toBe(true);
    expect(
      ['part.step', 'drawing.pdf', 'photo.png', 'drawing.dxf'].some(isBoardSetFile),
    ).toBe(false);
    expect(BOARD_SET_ACCEPT).toContain('.gko');
  });
});

describe('a file the BOM item form refuses', () => {
  it('says it is too large, or names what the form takes, board files included', () => {
    expect(describeRejection([{ name: 'huge.step', tooLarge: true }], 100)).toEqual({
      title: 'File too large',
      description: 'huge.step: the limit is 100 MB per file.',
    });
    const other = describeRejection([{ name: 'photo.png', tooLarge: false }], 100);
    expect(other.title).toBe('File type not supported');
    expect(other.description).toMatch(
      /STEP .* DXF or DWG .* Gerber, drill and Pick Place files/,
    );
    expect(other.description).toContain(
      'STEP (.step, .stp), STL (.stl) or Parasolid (.x_t, .x_b) for 3D parts',
    );
  });
});
