import type {
  AssemblyNode,
  CadUpload,
  CadUploadStatus,
  ConvertedFile,
} from '@/lib/api/cad-uploads';

export const isInFlight = (status: CadUploadStatus | undefined): boolean =>
  status === 'queued' || status === 'running';

const FAILURES: Record<string, string> = {
  archive_unreadable: 'The zip could not be read. Re-create it and try again.',
  archive_encrypted: 'The zip is password-protected. Upload an unencrypted zip.',
  archive_entry_too_large: 'A file in the zip is larger than the upload limit.',
  archive_too_large: 'The zip expands to far more than the upload limit allows.',
  archive_empty: 'The zip holds no files.',
  no_step_files: 'The zip holds no STEP files. Export your parts as STEP (AP242).',
  no_solids: 'None of the STEP files could be read as a part or assembly.',
  engine_rejected: 'The CAD engine refused these files.',
  invalid_engine_result:
    'The CAD engine returned an unexpected answer. This is a platform fault, not your file.',
  worker_crashed: 'Processing stopped unexpectedly more than once.',
  processing_failed: 'Processing failed after several attempts.',
  parasolid_not_converted: 'The Parasolid file could not be converted to a solid.',
  parasolid_no_reader: 'This installation cannot read Parasolid files yet.',
  not_parasolid: 'The file is named as a Parasolid file but is not one.',
  stl_not_converted: 'The STL mesh could not be rebuilt as a solid.',
  stl_no_reader: 'This installation cannot read STL meshes yet.',
  not_stl: 'The file is named as an STL file but is not one.',
};

export const NATIVE_CAD_FORMATS: Readonly<Record<string, string>> = {
  sldasm: 'SolidWorks',
  sldprt: 'SolidWorks',
  catpart: 'CATIA',
  catproduct: 'CATIA',
  prt: 'NX or Creo',
  asm: 'Creo or Solid Edge',
  ipt: 'Inventor',
  iam: 'Inventor',
  '3dm': 'Rhino',
  dwg: 'AutoCAD',
};
export const NATIVE_DRAWING_FORMATS: Readonly<Record<string, string>> = {
  drw: 'Creo',
  slddrw: 'SolidWorks',
  catdrawing: 'CATIA',
  idw: 'Inventor',
  dft: 'Solid Edge',
  dwg: 'AutoCAD',
};
export const PARASOLID_EXTENSIONS: readonly string[] = ['x_t', 'x_b'];
export const isParasolid = (fileName: string): boolean =>
  PARASOLID_EXTENSIONS.includes(extensionOf(fileName));
export const MESH_EXTENSIONS: readonly string[] = ['stl'];
export const isMesh = (fileName: string): boolean =>
  MESH_EXTENSIONS.includes(extensionOf(fileName));
const CONVERTED_EXTENSIONS: readonly string[] = [
  ...PARASOLID_EXTENSIONS,
  ...MESH_EXTENSIONS,
].map((extension) => `.${extension}`);
export const PACKED_ARCHIVES: readonly string[] = [
  'rar',
  '7z',
  'tar',
  'gz',
  'tgz',
  'bz2',
  'tbz',
  'tbz2',
  'xz',
  'txz',
  'zst',
  'cab',
  'arj',
  'lzh',
];

const CREO_VERSIONED = /\.(prt|asm|drw|frm|lay)\.\d+$/i;

export const extensionOf = (fileName: string): string =>
  (
    CREO_VERSIONED.exec(fileName)?.[1] ?? /\.([^.]+)$/.exec(fileName)?.[1]
  )?.toLowerCase() ?? '';
export const nativeCadFormat = (fileName: string): string | null =>
  NATIVE_CAD_FORMATS[extensionOf(fileName)] ?? null;
export const nativeDrawingFormat = (fileName: string): string | null =>
  NATIVE_DRAWING_FORMATS[extensionOf(fileName)] ?? null;
export const isPackedArchive = (fileName: string): boolean =>
  PACKED_ARCHIVES.includes(extensionOf(fileName));

export const isReadUpload = (fileName: string): boolean =>
  /\.(zip|step|stp|x_t|x_b|stl)$/i.test(fileName);

export const isDrawingFile = (fileName: string): boolean =>
  /\.(pdf|png|jpe?g)$/i.test(fileName);

export function sendingOf<T extends { name: string }>(
  files: readonly T[],
): { packed: T[]; alone: T[] } {
  if (!files.some((f) => isDrawingFile(f.name))) return { packed: [], alone: [...files] };
  const packed = files.filter(
    (f) =>
      isDrawingFile(f.name) || (isReadUpload(f.name) && extensionOf(f.name) !== 'zip'),
  );
  return { packed, alone: files.filter((f) => !packed.includes(f)) };
}

export function packNameOf(files: readonly { name: string }[]): string {
  const models = files.filter((f) => !isDrawingFile(f.name));
  const drawings = files.length - models.length;
  if (models.length === 1)
    return `${models[0]?.name.replace(/\.[^.]+$/, '') ?? 'model'} with drawings.zip`;
  const drawingsWord = `${drawings} drawing${drawings === 1 ? '' : 's'}`;
  return models.length === 0
    ? `${drawingsWord}.zip`
    : `${models.length} models and ${drawingsWord}.zip`;
}

export const UPLOAD_CARD_ACCEPT: Readonly<Record<string, string[]>> = {
  'application/zip': ['.zip'],
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'application/step': ['.step', '.stp'],
  'model/stl': ['.stl'],
  'application/octet-stream': [
    '.step',
    '.stp',
    ...CONVERTED_EXTENSIONS,
    ...new Set(
      [...Object.keys(NATIVE_CAD_FORMATS), ...Object.keys(NATIVE_DRAWING_FORMATS)].map(
        (extension) => `.${extension}`,
      ),
    ),
    ...PACKED_ARCHIVES.map((extension) => `.${extension}`),
  ],
};

export function rejectedFileMessage(
  file: { name: string; size: number },
  maxMb: number,
): string {
  const extension = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase() ?? '';
  if (isPackedArchive(file.name))
    return `${file.name} is a ${extension} archive, which is not read. Unpack it and upload a .zip of the STEP files.`;
  const drawing = nativeDrawingFormat(file.name);
  if (drawing !== null)
    return `${file.name} is a native ${drawing} drawing. Export it as PDF and upload that.`;
  if (nativeCadFormat(file.name) !== null)
    return `${file.name} is a native CAD file. Export it as STEP (AP242) and upload that.`;
  if (isReadUpload(file.name) && file.size > maxMb * 1024 * 1024)
    return `${file.name} is larger than ${maxMb} MB.`;
  return `${file.name}: upload a .zip of STEP files, or a .step / .stp file (a Parasolid .x_t / .x_b file and an .stl mesh are read too).`;
}

const DETAIL_IS_COMPLETE: ReadonlySet<string> = new Set([
  'no_step_files',
  'archive_empty',
]);

export function describeFailure(
  upload: Pick<CadUpload, 'errorCode' | 'errorDetail'>,
): string {
  if (upload.errorCode && DETAIL_IS_COMPLETE.has(upload.errorCode) && upload.errorDetail)
    return upload.errorDetail;
  const base =
    (upload.errorCode ? FAILURES[upload.errorCode] : undefined) ?? 'Processing failed.';
  return upload.errorDetail && upload.errorDetail !== base
    ? `${base} ${upload.errorDetail}`
    : base;
}

const UNIT_NAMES: Readonly<Record<string, string>> = {
  mm: 'millimetres',
  cm: 'centimetres',
  m: 'metres',
  in: 'inches',
  ft: 'feet',
};
const counted = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function meshLine(made: ConvertedFile): string {
  const mesh = made.mesh;
  const unit = mesh?.unit ?? 'mm';
  const held = [
    mesh?.triangles != null ? counted(mesh.triangles, 'triangle') : '',
    `read as ${UNIT_NAMES[unit] ?? unit}`,
  ]
    .filter(Boolean)
    .join(', ');
  const faces =
    made.faces !== null
      ? `: ${counted(made.faces, 'face')}${mesh?.freeFormFaces ? `, ${mesh.freeFormFaces.toLocaleString('en-US')} of them free-form` : ''}`
      : '';
  const left = mesh?.piecesLeftFlat
    ? ` ${counted(mesh.piecesLeftFlat, 'small piece')} of curved faces could not be rebuilt and stayed flat: check the features found there.`
    : '';
  return `${made.path} was rebuilt from its STL mesh (${held})${faces}.${left}`;
}

export function convertedLine(made: ConvertedFile): string {
  if (made.from === 'stl') return meshLine(made);
  const by = made.writtenBy ? ` (${made.writtenBy.replace(/-\d+$/, '')})` : '';
  const facts = [
    made.faces !== null
      ? `${made.faces.toLocaleString('en-US')} face${made.faces === 1 ? '' : 's'}`
      : '',
    made.maxToleranceMm !== null
      ? `within ${Number(made.maxToleranceMm.toPrecision(2))} mm`
      : '',
    made.filletsApproximated > 0
      ? `${made.filletsApproximated} fillet${made.filletsApproximated === 1 ? '' : 's'} approximated`
      : '',
  ]
    .filter(Boolean)
    .join(', ');
  return `${made.path} was converted from Parasolid${by}${facts ? `: ${facts}` : ''}.`;
}

export interface UploadSummary {
  items: number;
  distinctParts: number;
  drawings: number;
  warnings: string[];
}

export function summarize(upload: CadUpload): UploadSummary {
  const report = upload.result?.report;
  const warnings: string[] = [];
  for (const input of report?.inputs ?? []) {
    if (input.status === 'unreadable')
      warnings.push(`${input.file} could not be read and was left out.`);
    else if (input.inside)
      warnings.push(
        `${input.file} is already part of ${input.inside}, so it was not added twice.`,
      );
  }
  for (const skipped of upload.result?.skipped ?? [])
    warnings.push(`${skipped.path} was skipped (${skipped.reason}).`);
  for (const made of upload.result?.converted ?? []) warnings.push(convertedLine(made));
  for (const drawing of upload.drawings ?? [])
    if (!drawing.attached)
      warnings.push(
        `${drawing.path} was not kept with a part (${drawing.reason ?? 'no part of the pack shares its name'}).`,
      );
  for (const part of upload.result?.withoutModel ?? []) warnings.push(part.reason);
  const invalid = (report?.problems ?? []).filter(
    (p) => p.code === 'invalid_geometry',
  ).length;
  if (invalid > 0)
    warnings.push(
      `${invalid} part${invalid > 1 ? 's have' : ' has'} geometry the CAD engine flags as invalid.`,
    );
  return {
    items: upload.createdItemIds.length,
    distinctParts: report?.parts.length ?? 0,
    drawings: (upload.drawings ?? []).filter((drawing) => drawing.attached).length,
    warnings,
  };
}

export function madeLine(summary: UploadSummary): string {
  const made = `${summary.items} BOM items created from ${summary.distinctParts} distinct parts`;
  if (summary.drawings === 0) return made;
  const kept =
    summary.drawings === 1
      ? '1 drawing kept with its part'
      : `${summary.drawings} drawings kept with their parts`;
  return summary.items === 0 && summary.distinctParts === 0 ? kept : `${made} · ${kept}`;
}

export interface TreeRow {
  key: string;
  depth: number;
  name: string;
  quantity: number;
  kind: AssemblyNode['kind'];
  hasChildren: boolean;
}

export function visibleRows(
  roots: AssemblyNode[],
  collapsed: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (node: AssemblyNode, key: string, depth: number): void => {
    rows.push({
      key,
      depth,
      name: node.name,
      quantity: node.quantity,
      kind: node.kind,
      hasChildren: node.children.length > 0,
    });
    if (!collapsed.has(key))
      node.children.forEach((child, i) => {
        walk(child, `${key}.${i}`, depth + 1);
      });
  };
  roots.forEach((root, i) => {
    walk(root, String(i), 0);
  });
  return rows;
}
