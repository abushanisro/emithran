import { isPackedArchiveName } from '../../common/archive/expand-archive';
import { MAX_CAD_FILE_BYTES } from '../../common/upload-limits';

export type UploadKind = 'zip' | 'step' | 'parasolid' | 'stl';
export type UploadCheck =
  { ok: true; kind: UploadKind } | { ok: false; code: string; message: string };

const NATIVE_CAD = /\.(sldasm|sldprt|catpart|catproduct|prt|asm|ipt|iam|3dm|dwg)$/i;
const PARASOLID = /\.(x_t|x_b)$/i;

const STL = /\.(stl)$/i;

export const isParasolidName = (fileName: string): boolean => PARASOLID.test(fileName);
export const isStepName = (fileName: string): boolean => /\.(step|stp)$/i.test(fileName);

export type ConvertibleFormat = 'parasolid' | 'stl';
export const convertibleFormatOf = (fileName: string): ConvertibleFormat | null =>
  PARASOLID.test(fileName) ? 'parasolid' : STL.test(fileName) ? 'stl' : null;

export function looksLikeParasolid(bytes: Buffer): boolean {
  const head = bytes.subarray(0, 256).toString('latin1');
  return (
    head.startsWith('**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz') ||
    (head.startsWith('PS') && head.includes('TRANSMIT FILE'))
  );
}

export function looksLikeStl(bytes: Buffer): boolean {
  if (bytes.length >= 84) {
    const triangles = bytes.readUInt32LE(80);
    if (triangles > 0 && bytes.length === 84 + triangles * 50) return true;
  }
  const head = bytes.subarray(0, 2048).toString('latin1').trimStart().toLowerCase();
  return (
    head.startsWith('solid') &&
    bytes.subarray(0, 65536).toString('latin1').toLowerCase().includes('facet')
  );
}

export function skipReason(fileName: string): string {
  const extension = /\.([a-z0-9_]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  return NATIVE_CAD.test(fileName)
    ? `a native CAD file (.${extension}), not read: export it as STEP (AP242) and upload that`
    : 'not a STEP file';
}

export function checkUpload(name: string, bytes: Buffer): UploadCheck {
  const reject = (code: string, message: string): UploadCheck => ({
    ok: false,
    code,
    message,
  });
  if (bytes.length === 0) return reject('empty_file', `${name} is empty.`);
  if (bytes.length > MAX_CAD_FILE_BYTES)
    return reject(
      'file_too_large',
      `${name} is larger than ${MAX_CAD_FILE_BYTES / 1024 / 1024} MB.`,
    );

  if (/\.zip$/i.test(name)) {
    return bytes.readUInt32LE(0) === 0x04034b50
      ? { ok: true, kind: 'zip' }
      : reject('not_a_zip', `${name} is not a zip archive.`);
  }
  if (/\.(step|stp)$/i.test(name)) {
    const head = bytes.subarray(0, 64).toString('utf8').replace(/^﻿/, '').trimStart();
    return head.startsWith('ISO-10303-21')
      ? { ok: true, kind: 'step' }
      : reject('not_a_step', `${name} is not a STEP file.`);
  }
  if (PARASOLID.test(name)) {
    return looksLikeParasolid(bytes)
      ? { ok: true, kind: 'parasolid' }
      : reject('not_parasolid', `${name} is not a Parasolid file.`);
  }
  if (STL.test(name)) {
    return looksLikeStl(bytes)
      ? { ok: true, kind: 'stl' }
      : reject('not_stl', `${name} is not an STL file.`);
  }
  if (NATIVE_CAD.test(name)) {
    return reject(
      'native_cad_not_supported',
      `${name} is a native CAD file. Export it as STEP (AP242) and upload that.`,
    );
  }
  if (isPackedArchiveName(name)) {
    return reject(
      'unsupported_type',
      `${name} is a ${extensionOf(name)} archive, which is not read. Unpack it and upload a .zip of the STEP files.`,
    );
  }
  return reject(
    'unsupported_type',
    `${name}: upload a .zip of STEP files, or a .step / .stp file (a Parasolid .x_t / .x_b file and an .stl mesh are read too).`,
  );
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '(no extension)';
}

function heldByKind(paths: readonly string[]): string {
  const byType = new Map<string, number>();
  for (const path of paths) {
    const type = extensionOf(path);
    byType.set(type, (byType.get(type) ?? 0) + 1);
  }
  return [...byType]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, n]) => `${n} ${type}`)
    .join(', ');
}

function nestedAdvice(nested: readonly string[]): string {
  const names =
    nested.slice(0, 3).map(baseName).join(', ') +
    (nested.length > 3 ? ` and ${nested.length - 3} more` : '');
  return `An archive inside a zip is not unpacked: unpack ${names} and zip the STEP files ${nested.length === 1 ? 'it holds' : 'they hold'}.`;
}

const NO_STEP_FILES = 'The archive holds no STEP files.';

export function noStepFilesMessage(
  others: readonly string[],
  nested: readonly string[] = [],
): string {
  const advice =
    nested.length > 0
      ? nestedAdvice(nested)
      : 'Export your parts as STEP (AP242) and zip those.';
  const found = heldByKind([...others, ...nested]);
  return found === ''
    ? `${NO_STEP_FILES} ${advice}`
    : `${NO_STEP_FILES} It holds ${found}. ${advice}`;
}

export function drawingsBeforePartsMessage(
  others: readonly string[],
  nested: readonly string[] = [],
): string {
  const advice =
    'Drawings sent on their own are attached to the parts already in the BOM, and this BOM has no part yet, so there is nothing to attach them to. Import the 3D models first, then send this zip again.';
  return `${NO_STEP_FILES} It holds ${heldByKind([...others, ...nested])}. ${advice}${nested.length > 0 ? ` ${nestedAdvice(nested)}` : ''}`;
}
