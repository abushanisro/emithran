import { createHash } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import { CAD_BUCKET, type CadUploadRow } from './cad-upload.types';
import { isParasolidName, isStepName } from './check-upload';
import {
  IN_BOM,
  IN_PACK,
  linesOf,
  linesOfBom,
  pairDrawings,
  type BomPart,
  type DrawingPairing,
  type PairableItem,
  type PairedAmong,
  type PairedBy,
} from './pair-drawings';
import { poolSize } from '../../common/async/pool';
import { pickFromArchive, type LeftWhy } from '../../common/archive/expand-archive';
import { DatabaseService } from '../../common/database/database.service';
import { readAllRows } from '../../common/database/read-all-rows';
import { pickFromArchiveInWorker } from '../../common/heavy-work/heavy-work';
import { RESOURCE_LIMITS } from '../../common/resource-limits';
import { OBJECT_STORE, type ObjectStore } from '../../common/storage/object-store';
import { MAX_CAD_FILE_BYTES } from '../../common/upload-limits';
import { BOMItemsService } from '../bom-items/bom-items.service';
import {
  FileStorageService,
  sentFileName,
} from '../bom-items/services/file-storage.service';

const DRAWING_TYPES: ReadonlyMap<string, string> = new Map([
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
]);
const MAX_PACK_DRAWINGS = 200;
const MAX_PACK_ENTRIES = 10_000;
const megabytes = (bytes: number): number => Math.round(bytes / 1024 / 1024);

const WHY_LEFT: Readonly<Record<LeftWhy, string>> = {
  encrypted: 'it is encrypted, so it was not read',
  method: 'it is packed in a way that is not read',
  empty: 'it is empty',
  size: `it is larger than ${megabytes(MAX_CAD_FILE_BYTES)} MB, the most one file of a pack may be`,
  count: `the pack holds more than ${MAX_PACK_DRAWINGS} drawings, and the smallest ${MAX_PACK_DRAWINGS} were taken`,
  total:
    'the drawings of the pack are together larger than what a pack may unpack to, and the smallest were taken',
  damaged: 'its bytes do not unpack to what the pack says they are',
};

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const suffixOf = (path: string): string =>
  /\.[^./]+$/.exec(path)?.[0].toLowerCase() ?? '';
export const isDrawingName = (path: string): boolean => DRAWING_TYPES.has(suffixOf(path));

export function isDrawingsOnlyPack(zip: Buffer): boolean {
  const listed = pickFromArchive(zip, {
    suffixes: [''],
    maxEntries: MAX_PACK_ENTRIES,
    maxFiles: 0,
    maxFileBytes: 0,
    maxTotalBytes: 0,
  });
  if (!listed.ok) return false;
  const names = listed.left.map((entry) => entry.name);
  return (
    names.some(isDrawingName) &&
    !names.some((name) => isStepName(name) || isParasolidName(name))
  );
}

export interface PackDrawing {
  path: string;
  sha256: string | null;
  sizeBytes: number | null;
  bytes: Buffer | null;
  pairing: DrawingPairing;
  workPath: string | null;
  itemPath: string | null;
  bomItemId: string | null;
  failed?: string;
}

export interface BomPartWithDrawing extends BomPart {
  drawingPath: string | null;
}

export interface DrawingsToParts {
  drawings: PackDrawing[];
  attached: { path: string; part: string; itemIds: string[] }[];
  unattached: { path: string; reason: string }[];
}

export interface CadUploadDrawingRow {
  id: string;
  upload_id: string;
  organization_id: string;
  path: string;
  sha256: string | null;
  size_bytes: number | null;
  storage_path: string | null;
  paired_by: PairedBy | null;
  paired_file: string | null;
  paired_definition: string | null;
  paired_name: string | null;
  reason: string | null;
  bom_item_id: string | null;
  created_at: string;
  reading: unknown;
  reader: string | null;
  read_at: string | null;
  read_by: string | null;
  read_error: string | null;
  earlier_readings: Pick<
    CadUploadDrawingRow,
    'reading' | 'reader' | 'read_at' | 'read_by'
  >[];
}

const DRAWING_PARSES_AT_ONCE = poolSize(process.env.DRAWING_PARSES_AT_ONCE, 4);

@Injectable()
export class PackDrawingsService {
  private readonly logger = new Logger(PackDrawingsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly bomItems: BOMItemsService,
    private readonly files: FileStorageService,
    @Inject(OBJECT_STORE) private readonly objects: ObjectStore,
  ) {}

  private get admin() {
    return this.database.getPrivilegedClient(
      'cad-upload runner: keep the drawings found in a queued CAD upload',
    );
  }

  private workPrefix(row: Pick<CadUploadRow, 'id' | 'organization_id'>): string {
    return `cad-uploads/${row.organization_id}/${row.id}/drawings/`;
  }

  private warn(what: string, row: Pick<CadUploadRow, 'id'>, error: unknown): void {
    this.logger.warn(
      `${what} of CAD upload ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  async read(
    row: CadUploadRow,
    zip: Buffer,
    items: readonly PairableItem[],
    usedBytes: number,
    among: PairedAmong = IN_PACK,
  ): Promise<PackDrawing[]> {
    try {
      const archive = await pickFromArchiveInWorker(zip, {
        suffixes: [...DRAWING_TYPES.keys()],
        maxEntries: MAX_PACK_ENTRIES,
        maxFiles: MAX_PACK_DRAWINGS,
        maxFileBytes: MAX_CAD_FILE_BYTES,
        maxTotalBytes: Math.max(0, RESOURCE_LIMITS.archiveMaxExpandedBytes - usedBytes),
      });
      if (!archive.ok) {
        this.logger.warn(
          `The drawings of CAD upload ${row.id} were not looked for: ${archive.message}`,
        );
        return [];
      }
      const picked = [
        ...new Map(archive.picked.map((entry) => [entry.path, entry])).values(),
      ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const pairingOf = new Map(
        pairDrawings(
          picked.map((entry) => entry.path),
          items,
          among,
        ).map((pairing) => [pairing.path, pairing]),
      );
      const drawings = picked.map((entry): PackDrawing => ({
        path: entry.path,
        sha256: createHash('sha256').update(entry.bytes).digest('hex'),
        sizeBytes: entry.bytes.length,
        bytes: entry.bytes,
        pairing: pairingOf.get(entry.path) ?? {
          path: entry.path,
          paired: false,
          reason: among.none,
        },
        workPath: null,
        itemPath: null,
        bomItemId: null,
      }));
      const taken = new Set(drawings.map((drawing) => drawing.path));
      for (const left of archive.left) {
        if (taken.has(left.path)) continue;
        taken.add(left.path);
        drawings.push({
          path: left.path,
          sha256: null,
          sizeBytes: null,
          bytes: null,
          pairing: { path: left.path, paired: false, reason: WHY_LEFT[left.why] },
          workPath: null,
          itemPath: null,
          bomItemId: null,
        });
      }
      return drawings;
    } catch (error) {
      this.warn('The drawings were not read', row, error);
      return [];
    }
  }

  async kept(row: CadUploadRow): Promise<PackDrawing[] | null> {
    try {
      const { data, error } = await this.admin
        .from('cad_upload_drawings')
        .select('*')
        .eq('upload_id', row.id)
        .order('path', { ascending: true });
      if (error) throw new Error(error.message);
      const rows = data as CadUploadDrawingRow[];
      if (rows.length === 0) return null;
      const drawings: PackDrawing[] = [];
      for (const stored of rows) {
        const pairing: DrawingPairing = stored.paired_by
          ? {
              path: stored.path,
              paired: true,
              by: stored.paired_by,
              target: {
                file: stored.paired_file,
                definition: stored.paired_definition,
                name: stored.paired_name ?? '',
              },
            }
          : {
              path: stored.path,
              paired: false,
              reason:
                stored.reason ?? 'no part or model file of the pack shares its name',
            };
        const held = stored.storage_path?.startsWith(this.workPrefix(row))
          ? stored.storage_path
          : null;
        const bytes = held ? await this.objects.get(CAD_BUCKET, held) : null;
        if (pairing.paired && !bytes) return null;
        drawings.push({
          path: stored.path,
          sha256: stored.sha256,
          sizeBytes: stored.size_bytes,
          bytes,
          pairing,
          workPath: held,
          itemPath: null,
          bomItemId: null,
        });
      }
      return drawings;
    } catch (error) {
      this.warn('The kept drawings were not read', row, error);
      return null;
    }
  }

  async keep(row: CadUploadRow, drawings: PackDrawing[]): Promise<void> {
    for (const drawing of drawings) {
      if (!drawing.pairing.paired || !drawing.bytes || !drawing.sha256) continue;
      const path = `${this.workPrefix(row)}${drawing.sha256}${suffixOf(drawing.path)}`;
      try {
        await this.objects.put(CAD_BUCKET, path, drawing.bytes, { upsert: true });
        drawing.workPath = path;
      } catch (error) {
        drawing.failed = 'its copy could not be kept';
        this.warn(`${drawing.path} was not kept`, row, error);
      }
    }
    await this.save(row, drawings);
  }

  byLine(
    drawings: readonly PackDrawing[],
    items: readonly Pick<PairableItem, 'key' | 'file' | 'definition'>[],
  ): Map<string, PackDrawing> {
    const of = new Map<string, PackDrawing>();
    const ofPart = (drawing: PackDrawing): number =>
      drawing.pairing.paired && drawing.pairing.target.file === null ? 0 : 1;
    for (const drawing of [...drawings].sort((a, b) => ofPart(a) - ofPart(b))) {
      if (!drawing.pairing.paired || !drawing.bytes) continue;
      for (const key of linesOf(drawing.pairing.target, items))
        if (!of.has(key)) of.set(key, drawing);
    }
    return of;
  }

  async attach(
    row: CadUploadRow,
    drawing: PackDrawing,
    item: { id: string; partNumber: string },
  ): Promise<boolean> {
    if (!drawing.bytes) return false;
    try {
      if (!drawing.itemPath) {
        const name = fileName(drawing.path);
        const uploaded = await this.files.uploadFile(
          {
            fieldname: 'file2d',
            originalname: name,
            encoding: '7bit',
            mimetype: DRAWING_TYPES.get(suffixOf(name)) ?? 'application/pdf',
            size: drawing.bytes.length,
            buffer: drawing.bytes,
          },
          '2d',
          row.created_by,
          row.project_id ?? '',
          item.id,
        );
        drawing.itemPath = uploaded.storagePath;
        drawing.bomItemId = item.id;
      }
      await this.bomItems.setFile2dPathForUpload(item.id, drawing.itemPath);
      return true;
    } catch (error) {
      if (!drawing.bomItemId) drawing.failed = 'its copy could not be kept with the part';
      this.warn(`${drawing.path} was not attached`, row, error);
      return false;
    }
  }

  async partsOf(bomId: string): Promise<BomPartWithDrawing[]> {
    interface Row {
      id: string;
      name: string;
      part_number: string | null;
      parent_item_id: string | null;
      quantity: number | null;
      file_3d_path: string | null;
      file_step_path: string | null;
      file_2d_path: string | null;
    }
    const { data, error } = await readAllRows<Row>((from, to) =>
      this.admin
        .from('bom_items')
        .select(
          'id, name, part_number, parent_item_id, quantity, file_3d_path, file_step_path, file_2d_path',
        )
        .eq('bom_id', bomId)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    );
    if (error) throw new Error(`could not read the parts of the BOM: ${error.message}`);
    return data.map((part) => {
      const modelPath = part.file_step_path ?? part.file_3d_path;
      return {
        id: part.id,
        parentId: part.parent_item_id,
        name: part.name,
        partNumber: part.part_number,
        quantity: part.quantity ?? 1,
        modelFile: modelPath ? sentFileName(modelPath) : null,
        modelPath,
        drawingPath: part.file_2d_path,
      };
    });
  }

  private async isStoredAt(drawing: PackDrawing, path: string): Promise<boolean> {
    try {
      const stored = await this.files.download(path);
      return (
        stored !== null &&
        drawing.sha256 !== null &&
        createHash('sha256').update(stored).digest('hex') === drawing.sha256
      );
    } catch {
      return false;
    }
  }

  async attachToParts(
    row: CadUploadRow,
    zip: Buffer,
    parts: readonly BomPartWithDrawing[],
  ): Promise<DrawingsToParts> {
    const lines = linesOfBom(parts);
    const drawings = await this.read(row, zip, lines, 0, IN_BOM);
    const partOf = new Map(parts.map((part) => [part.id, part]));
    const itemsOf = new Map<PackDrawing, string[]>();
    const keptBy = new Map<PackDrawing, string>();
    for (const [itemId, drawing] of this.byLine(drawings, lines)) {
      const part = partOf.get(itemId);
      if (!part) continue;
      let has = false;
      if (part.drawingPath === null) {
        has = await this.attach(row, drawing, {
          id: part.id,
          partNumber: part.partNumber ?? '',
        });
      } else if (await this.isStoredAt(drawing, part.drawingPath)) {
        has = true;
        drawing.itemPath ??= part.drawingPath;
        drawing.bomItemId ??= part.id;
      } else {
        keptBy.set(drawing, part.name);
      }
      if (has) itemsOf.set(drawing, [...(itemsOf.get(drawing) ?? []), part.id]);
    }
    const attached: DrawingsToParts['attached'] = [];
    const unattached: DrawingsToParts['unattached'] = [];
    for (const drawing of drawings) {
      if (!drawing.pairing.paired) {
        unattached.push({ path: drawing.path, reason: drawing.pairing.reason });
        continue;
      }
      const itemIds = itemsOf.get(drawing);
      if (itemIds) {
        if (drawing.bomItemId === null || !itemIds.includes(drawing.bomItemId))
          drawing.bomItemId = itemIds[0];
        delete drawing.failed;
        attached.push({ path: drawing.path, part: drawing.pairing.target.name, itemIds });
        continue;
      }
      if (drawing.itemPath !== null)
        await this.files
          .removeUnreferencedFiles([drawing.itemPath])
          .catch((error: unknown) => {
            this.warn(`The unused copy of ${drawing.path} was not removed`, row, error);
          });
      drawing.itemPath = null;
      drawing.bomItemId = null;
      const holder = keptBy.get(drawing);
      drawing.failed =
        holder !== undefined
          ? `${holder} already has a drawing: a part keeps one drawing`
          : (drawing.failed ?? 'its copy could not be kept with the part');
      unattached.push({ path: drawing.path, reason: drawing.failed });
    }
    return { drawings, attached, unattached };
  }

  async save(row: CadUploadRow, drawings: readonly PackDrawing[]): Promise<void> {
    try {
      const cleared = await this.admin
        .from('cad_upload_drawings')
        .delete()
        .eq('upload_id', row.id);
      if (cleared.error) throw new Error(cleared.error.message);
      if (drawings.length === 0) return;
      const { error } = await this.admin.from('cad_upload_drawings').insert(
        drawings.map((drawing) => {
          const storagePath = drawing.pairing.paired
            ? (drawing.itemPath ?? drawing.workPath)
            : null;
          return {
            upload_id: row.id,
            organization_id: row.organization_id,
            path: drawing.path,
            sha256: drawing.sha256,
            size_bytes: drawing.sizeBytes,
            storage_path: storagePath,
            paired_by: drawing.pairing.paired ? drawing.pairing.by : null,
            paired_file: drawing.pairing.paired ? drawing.pairing.target.file : null,
            paired_definition: drawing.pairing.paired
              ? drawing.pairing.target.definition
              : null,
            paired_name: drawing.pairing.paired ? drawing.pairing.target.name : null,
            reason: drawing.pairing.paired
              ? storagePath
                ? null
                : (drawing.failed ?? 'its copy could not be kept')
              : drawing.pairing.reason,
            bom_item_id: drawing.pairing.paired ? drawing.bomItemId : null,
          };
        }),
      );
      if (error) throw new Error(error.message);
    } catch (error) {
      this.warn('The drawings were not recorded', row, error);
    }
  }

  async settle(row: CadUploadRow, drawings: readonly PackDrawing[]): Promise<void> {
    await this.save(row, drawings);
    const work = drawings.flatMap((drawing) =>
      drawing.workPath ? [drawing.workPath] : [],
    );
    if (work.length === 0) return;
    await this.objects.remove(CAD_BUCKET, [...new Set(work)]).catch((error: unknown) => {
      this.warn('The kept copies of the drawings were not removed', row, error);
    });
  }

  async clear(row: Pick<CadUploadRow, 'id' | 'organization_id'>): Promise<void> {
    try {
      const { data, error } = await this.admin
        .from('cad_upload_drawings')
        .select('storage_path')
        .eq('upload_id', row.id);
      if (error) throw new Error(error.message);
      const rows = data as Pick<CadUploadDrawingRow, 'storage_path'>[];
      if (rows.length === 0) return;
      const work = rows.flatMap((stored) =>
        stored.storage_path?.startsWith(this.workPrefix(row))
          ? [stored.storage_path]
          : [],
      );
      if (work.length > 0) await this.objects.remove(CAD_BUCKET, [...new Set(work)]);
      const cleared = await this.admin
        .from('cad_upload_drawings')
        .delete()
        .eq('upload_id', row.id);
      if (cleared.error) throw new Error(cleared.error.message);
    } catch (error) {
      this.warn('The drawings were not cleared', row, error);
    }
  }

  withoutDrawings<T extends { path: string }>(
    skipped: readonly T[],
    drawings: readonly PackDrawing[],
  ): T[] {
    const paths = new Set(drawings.map((drawing) => drawing.path));
    return skipped.filter((entry) => !paths.has(entry.path));
  }
}
