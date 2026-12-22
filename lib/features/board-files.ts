export const BOARD_FILE_EXTENSIONS: readonly string[] = [
  'gtl',
  'gbl',
  'gts',
  'gbs',
  'gto',
  'gbo',
  'gtp',
  'gbp',
  'gko',
  'gpt',
  'gpb',
  'gd1',
  'gg1',
  'txt',
  'drr',
];
export const BOARD_TABLE_EXTENSIONS: readonly string[] = ['csv', 'tsv', 'xlsx', 'xlsm'];
export const BOARD_SET_ACCEPT: readonly string[] = [
  ...BOARD_FILE_EXTENSIONS,
  ...BOARD_TABLE_EXTENSIONS,
  'zip',
].map((e) => `.${e}`);

const extensionOf = (name: string) =>
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';

export function isBoardSetFile(name: string): boolean {
  const ext = extensionOf(name);
  return (
    BOARD_FILE_EXTENSIONS.includes(ext) ||
    BOARD_TABLE_EXTENSIONS.includes(ext) ||
    ext === 'zip'
  );
}

export interface RejectedFile {
  name: string;
  tooLarge: boolean;
}

export function describeRejection(
  rejected: readonly RejectedFile[],
  maxMb: number,
): { title: string; description: string } {
  const names = rejected.map((r) => r.name).join(', ');
  const tooLarge = rejected.some((r) => r.tooLarge);
  return {
    title: tooLarge ? 'File too large' : 'File type not supported',
    description: `${names}: ${
      tooLarge
        ? `the limit is ${maxMb} MB per file.`
        : "this form takes STEP (.step, .stp), STL (.stl) or Parasolid (.x_t, .x_b) for 3D parts, DXF or DWG for drawings, and a circuit board's Gerber, drill and Pick Place files (or one .zip of them)."
    }`,
  };
}
