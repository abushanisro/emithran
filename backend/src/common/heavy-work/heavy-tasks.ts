import * as ExcelJS from 'exceljs';

import { workbookToData, type SheetData } from './workbook-data';
import {
  expandArchive,
  pickFromArchive,
  type ArchiveLimits,
  type ExpandedArchive,
  type PickLimits,
  type PickedArchive,
} from '../archive/expand-archive';
import { verifyZip, type ZipLimits } from '../archive/inspect-zip';
import { drawMesh, type MeshPicture } from '../model-picture/draw-mesh';
import { MeshError, readMesh } from '../model-picture/read-mesh';

export type HeavyTask =
  | { kind: 'workbook'; bytes: Uint8Array; limits: ZipLimits }
  | { kind: 'archive'; name: string; bytes: Uint8Array; limits: ArchiveLimits }
  | { kind: 'archive-pick'; bytes: Uint8Array; limits: PickLimits }
  | {
      kind: 'model-picture';
      name: string;
      bytes: Uint8Array;
      width: number;
      height: number;
    };

export type HeavyResult =
  | { kind: 'workbook'; ok: true; sheets: SheetData[] }
  | { kind: 'workbook'; ok: false; message: string }
  | { kind: 'archive'; archive: ExpandedArchive }
  | { kind: 'archive-pick'; archive: PickedArchive }
  | { kind: 'model-picture'; ok: true; picture: MeshPicture; triangles: number }
  | { kind: 'model-picture'; ok: false; message: string };

const asBuffer = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function readWorkbook(bytes: Buffer, limits: ZipLimits): Promise<HeavyResult> {
  const verdict = verifyZip(bytes, limits);
  if (!verdict.ok) {
    const message =
      verdict.code === 'archive_unreadable'
        ? 'The file is not a readable .xlsx workbook.'
        : `The workbook was refused: ${verdict.message}`;
    return { kind: 'workbook', ok: false, message };
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch {
    return {
      kind: 'workbook',
      ok: false,
      message: 'The file is not a readable .xlsx workbook.',
    };
  }
  return { kind: 'workbook', ok: true, sheets: workbookToData(workbook) };
}

function drawModelPicture(
  name: string,
  bytes: Uint8Array,
  width: number,
  height: number,
): HeavyResult {
  try {
    const corners = readMesh(name, bytes);
    return {
      kind: 'model-picture',
      ok: true,
      picture: drawMesh(corners, width, height),
      triangles: corners.length / 9,
    };
  } catch (error) {
    if (error instanceof MeshError)
      return { kind: 'model-picture', ok: false, message: error.message };
    throw error;
  }
}

export async function runHeavyTask(task: HeavyTask): Promise<HeavyResult> {
  if (task.kind === 'workbook') return readWorkbook(asBuffer(task.bytes), task.limits);
  if (task.kind === 'model-picture')
    return drawModelPicture(task.name, task.bytes, task.width, task.height);
  if (task.kind === 'archive-pick')
    return {
      kind: 'archive-pick',
      archive: pickFromArchive(asBuffer(task.bytes), task.limits),
    };
  return {
    kind: 'archive',
    archive: expandArchive(task.name, asBuffer(task.bytes), task.limits),
  };
}

export function transferables(result: HeavyResult): ArrayBuffer[] {
  if (result.kind === 'model-picture')
    return result.ok ? [result.picture.rgba.buffer as ArrayBuffer] : [];
  const entries: { bytes: Buffer }[] =
    result.kind === 'archive' && result.archive.ok
      ? result.archive.entries
      : result.kind === 'archive-pick' && result.archive.ok
        ? result.archive.picked
        : [];
  return entries.map((entry) => {
    const { bytes } = entry;
    if (bytes.byteOffset !== 0 || bytes.byteLength !== bytes.buffer.byteLength)
      entry.bytes = Buffer.from(new Uint8Array(bytes).buffer);
    return entry.bytes.buffer as ArrayBuffer;
  });
}
