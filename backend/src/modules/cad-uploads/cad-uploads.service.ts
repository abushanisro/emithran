import { createHash } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { CadUploadRunner } from './cad-upload-runner';
import { CAD_BUCKET, rustCoreAnalyses, type CadUploadRow } from './cad-upload.types';
import { checkUpload, type UploadKind } from './check-upload';
import { isDrawingsOnlyPack, type CadUploadDrawingRow } from './pack-drawings.service';
import { AuditService } from '../../common/audit/audit.service';
import { DatabaseService } from '../../common/database/database.service';
import { OBJECT_STORE, type ObjectStore } from '../../common/storage/object-store';
import { BOMItemsService } from '../bom-items/bom-items.service';

export interface NewUpload {
  fileName: string;
  bytes: Buffer;
  bomId?: string;
  held?: boolean;
  userId: string;
  organizationId: string;
  token: string;
}

const ITEM_CHECK_BATCH = 200;

type UploadStart =
  { status: 'queued' } | { status: 'analysed'; result: { drawingsOnly: true } };

function startOf(kind: UploadKind, bytes: Buffer): UploadStart {
  return rustCoreAnalyses() && kind === 'zip' && isDrawingsOnlyPack(bytes)
    ? { status: 'analysed', result: { drawingsOnly: true } }
    : { status: 'queued' };
}

function storedExtension(kind: UploadKind, fileName: string): string {
  if (kind === 'zip') return 'zip';
  if (kind === 'parasolid') return /\.x_b$/i.test(fileName) ? 'x_b' : 'x_t';
  if (kind === 'stl') return 'stl';
  return 'step';
}

@Injectable()
export class CadUploadsService {
  private readonly logger = new Logger(CadUploadsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly bomItems: BOMItemsService,
    private readonly runner: CadUploadRunner,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORE) private readonly objects: ObjectStore,
  ) {}

  async create(input: NewUpload): Promise<{ upload: CadUploadRow; duplicate: boolean }> {
    const result = await this.storeAndQueue(input);
    if (!result.duplicate) {
      await this.audit.recordBestEffort({
        action: 'upload.created',
        targetType: 'cad_upload',
        targetId: result.upload.id,
        organizationId: input.organizationId,
        meta: { fileName: input.fileName, sizeBytes: input.bytes.length },
      });
    }
    return result;
  }

  private async storeAndQueue(
    input: NewUpload,
  ): Promise<{ upload: CadUploadRow; duplicate: boolean }> {
    const check = checkUpload(input.fileName, input.bytes);
    if (!check.ok)
      throw new BadRequestException({ code: check.code, message: check.message });
    if (input.held) return this.storeHeld(input, check.kind);
    if (!input.bomId)
      throw new BadRequestException({ code: 'no_bom', message: 'bomId is required.' });
    const bomId = input.bomId;

    const projectId = await this.bomItems.getProjectIdForBOM(
      bomId,
      input.userId,
      input.token,
    );

    const admin = this.database.getPrivilegedClient(
      'cad-upload: store the uploaded file and queue its job after an RLS check of the BOM',
    );
    const sha256 = createHash('sha256').update(input.bytes).digest('hex');
    const storagePath = `cad-uploads/${input.organizationId}/${sha256}.${storedExtension(check.kind, input.fileName)}`;

    const existing = await this.find(admin, bomId, sha256);
    if (existing && (await this.isRepeat(admin, existing)))
      return { upload: existing, duplicate: true };

    if (!existing || existing.source_deleted_at)
      await this.objects.put(CAD_BUCKET, storagePath, input.bytes, { upsert: true });

    const start = startOf(check.kind, input.bytes);
    if (existing)
      return { upload: await this.requeue(admin, existing.id, start), duplicate: false };

    const inserted = await admin
      .from('cad_uploads')
      .insert({
        organization_id: input.organizationId,
        created_by: input.userId,
        bom_id: bomId,
        project_id: projectId,
        file_name: input.fileName,
        sha256,
        size_bytes: input.bytes.length,
        storage_path: storagePath,
        ...(start.status === 'analysed' ? start : {}),
      })
      .select('*')
      .single();
    if (!inserted.error) {
      this.runner.wake();
      return { upload: inserted.data as CadUploadRow, duplicate: false };
    }
    if (inserted.error.code !== '23505')
      throw new Error(`Could not queue the upload: ${inserted.error.message}`);

    const raced = await this.find(admin, bomId, sha256);
    if (!raced) throw new Error('Could not read the existing upload');
    return (await this.isRepeat(admin, raced))
      ? { upload: raced, duplicate: true }
      : { upload: await this.requeue(admin, raced.id, start), duplicate: false };
  }

  private async storeHeld(
    input: NewUpload,
    kind: UploadKind,
  ): Promise<{ upload: CadUploadRow; duplicate: boolean }> {
    const admin = this.database.getPrivilegedClient(
      'cad-upload: store a held upload of the caller and queue its reading',
    );
    const sha256 = createHash('sha256').update(input.bytes).digest('hex');
    const waiting = await admin
      .from('cad_uploads')
      .select('*')
      .eq('created_by', input.userId)
      .eq('organization_id', input.organizationId)
      .eq('sha256', sha256)
      .eq('held', true)
      .is('approved_at', null)
      .neq('status', 'failed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (waiting.error)
      throw new Error(`Could not look up the upload: ${waiting.error.message}`);
    if (waiting.data) return { upload: waiting.data as CadUploadRow, duplicate: true };

    const storagePath = `cad-uploads/${input.organizationId}/${sha256}.${storedExtension(kind, input.fileName)}`;
    await this.objects.put(CAD_BUCKET, storagePath, input.bytes, { upsert: true });
    const inserted = await admin
      .from('cad_uploads')
      .insert({
        organization_id: input.organizationId,
        created_by: input.userId,
        bom_id: null,
        project_id: null,
        held: true,
        file_name: input.fileName,
        sha256,
        size_bytes: input.bytes.length,
        storage_path: storagePath,
      })
      .select('*')
      .single();
    if (inserted.error)
      throw new Error(`Could not queue the upload: ${inserted.error.message}`);
    this.runner.wake();
    return { upload: inserted.data as CadUploadRow, duplicate: false };
  }

  async approve(
    id: string,
    bomId: string,
    userId: string,
    token: string,
  ): Promise<CadUploadRow> {
    const upload = await this.get(id, token);
    if (!upload.held || upload.created_by !== userId)
      throw new NotFoundException(`Upload ${id} not found`);
    if (upload.approved_at) {
      if (upload.bom_id === bomId) return upload;
      throw new ConflictException({
        code: 'upload_already_approved',
        message: 'This upload was already put in another BOM.',
      });
    }
    if (upload.status === 'failed')
      throw new ConflictException({
        code: 'upload_failed',
        message:
          upload.error_detail ?? 'This upload could not be read. Drop the file again.',
      });
    const projectId = await this.bomItems.getProjectIdForBOM(bomId, userId, token);

    const admin = this.database.getPrivilegedClient(
      'cad-upload: approve a held upload of the caller into a BOM they can see',
    );
    const already = await this.find(admin, bomId, upload.sha256);
    if (already)
      throw new ConflictException({
        code: 'upload_already_in_bom',
        message: 'This file is already imported into that BOM.',
      });
    const approved = await admin
      .from('cad_uploads')
      .update({
        bom_id: bomId,
        project_id: projectId,
        approved_at: new Date().toISOString(),
      })
      .eq('id', id)
      .is('approved_at', null)
      .select('*')
      .maybeSingle();
    if (approved.error) {
      if (approved.error.code === '23505')
        throw new ConflictException({
          code: 'upload_already_in_bom',
          message: 'This file is already imported into that BOM.',
        });
      throw new Error(`Could not approve the upload: ${approved.error.message}`);
    }
    if (!approved.data) return this.get(id, token);
    this.runner.wake();
    await this.audit.recordBestEffort({
      action: 'upload.approved',
      targetType: 'cad_upload',
      targetId: id,
      organizationId: upload.organization_id,
      meta: { fileName: upload.file_name, bomId },
    });
    return approved.data as CadUploadRow;
  }

  async get(id: string, token: string): Promise<CadUploadRow> {
    const { data, error } = await this.database
      .getUserClient(token)
      .from('cad_uploads')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(`Could not read the upload: ${error.message}`);
    if (!data) throw new NotFoundException(`Upload ${id} not found`);
    return data as CadUploadRow;
  }

  async drawings(id: string, token: string): Promise<CadUploadDrawingRow[]> {
    const { data, error } = await this.database
      .getUserClient(token)
      .from('cad_upload_drawings')
      .select('*')
      .eq('upload_id', id)
      .order('path', { ascending: true });
    if (error) {
      this.logger.warn(
        `The drawings of upload ${id} could not be read: ${error.message}`,
      );
      return [];
    }
    return data as CadUploadDrawingRow[];
  }

  private async find(
    admin: ReturnType<DatabaseService['getPrivilegedClient']>,
    bomId: string,
    sha256: string,
  ): Promise<CadUploadRow | null> {
    const { data, error } = await admin
      .from('cad_uploads')
      .select('*')
      .eq('bom_id', bomId)
      .eq('sha256', sha256)
      .maybeSingle();
    if (error) throw new Error(`Could not look up the upload: ${error.message}`);
    return (data as CadUploadRow | null) ?? null;
  }

  private async isRepeat(
    admin: ReturnType<DatabaseService['getPrivilegedClient']>,
    upload: CadUploadRow,
  ): Promise<boolean> {
    if (upload.status === 'failed') return false;
    if (upload.status !== 'done') return true;
    return this.anyItemLeft(admin, upload.created_item_ids);
  }

  private async anyItemLeft(
    admin: ReturnType<DatabaseService['getPrivilegedClient']>,
    ids: string[],
  ): Promise<boolean> {
    for (let i = 0; i < ids.length; i += ITEM_CHECK_BATCH) {
      const { data, error } = await admin
        .from('bom_items')
        .select('id')
        .in('id', ids.slice(i, i + ITEM_CHECK_BATCH))
        .limit(1);
      if (error)
        throw new Error(
          `Could not check the items of the earlier upload: ${error.message}`,
        );
      if (data && data.length > 0) return true;
    }
    return false;
  }

  private async requeue(
    admin: ReturnType<DatabaseService['getPrivilegedClient']>,
    id: string,
    start: UploadStart,
  ): Promise<CadUploadRow> {
    const retried = await admin
      .from('cad_uploads')
      .update({
        ...start,
        attempts: 0,
        materialize_attempts: 0,
        error_code: null,
        error_detail: null,
        finished_at: null,
        source_deleted_at: null,
      })
      .eq('id', id)
      .select('*')
      .single();
    if (retried.error)
      throw new Error(`Could not requeue the upload: ${retried.error.message}`);
    this.runner.wake();
    return retried.data as CadUploadRow;
  }
}
