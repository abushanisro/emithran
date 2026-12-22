import {
  Inject,
  Injectable,
  Logger,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import type { DbClient } from '../../../common/db/postgrest-client';
import { DatabaseService } from '../../../common/database/database.service';
import { OBJECT_STORE, type ObjectStore } from '../../../common/storage/object-store';
import * as crypto from 'crypto';
import { gzip } from 'zlib';
import { promisify } from 'util';
import { MAX_CAD_FILE_BYTES } from '../../../common/upload-limits';

const gzipAsync = promisify(gzip);

interface UploadedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export type StoredFileType = '3d' | '2d' | 'dxf' | 'board' | 'blank';

export function sentFileName(storagePath: string): string {
  return storagePath.slice(storagePath.lastIndexOf('/') + 1).replace(/^\d{13}_/, '');
}

@Injectable()
export class FileStorageService {
  private readonly logger = new Logger(FileStorageService.name);
  private database: DbClient;
  private readonly BUCKET_NAME = 'bom-files';
  private readonly MAX_FILE_SIZE = MAX_CAD_FILE_BYTES;

  private readonly ALLOWED_3D_TYPES = [
    'application/step',
    'application/sla',
    'model/stl',
    'application/octet-stream',
  ];

  private readonly ALLOWED_2D_TYPES = [
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/jpg',
  ];

  private readonly ALLOWED_3D_EXTENSIONS = [
    '.stp',
    '.step',
    '.stl',
    '.obj',
    '.iges',
    '.igs',
  ];
  private readonly ALLOWED_BLANK_EXTENSIONS = ['.stp', '.step'];
  private readonly ALLOWED_2D_EXTENSIONS = [
    '.pdf',
    '.dwg',
    '.dxf',
    '.png',
    '.jpg',
    '.jpeg',
  ];

  constructor(
    private readonly databaseService: DatabaseService,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {
    this.database = this.databaseService.getPrivilegedClient(
      'storage: which stored files are still referenced',
    );
  }

  private readonly ALLOWED_DXF_EXTENSIONS = ['.dxf', '.dwg'];
  private readonly ALLOWED_BOARD_EXTENSIONS = ['.zip'];

  private validateFile(file: UploadedFile, fileType: StoredFileType): void {
    if (file.size > this.MAX_FILE_SIZE) {
      throw new BadRequestException(
        `File size exceeds maximum allowed size of ${this.MAX_FILE_SIZE / 1024 / 1024}MB`,
      );
    }

    const extension = '.' + file.originalname.split('.').pop()?.toLowerCase();
    const allowedExtensions =
      fileType === '3d'
        ? this.ALLOWED_3D_EXTENSIONS
        : fileType === 'blank'
          ? this.ALLOWED_BLANK_EXTENSIONS
          : fileType === 'dxf'
            ? this.ALLOWED_DXF_EXTENSIONS
            : fileType === 'board'
              ? this.ALLOWED_BOARD_EXTENSIONS
              : this.ALLOWED_2D_EXTENSIONS;

    if (!allowedExtensions.includes(extension)) {
      throw new BadRequestException(
        `Invalid file extension. Allowed extensions for ${fileType} files: ${allowedExtensions.join(', ')}`,
      );
    }

    if (fileType === 'dxf' || fileType === 'board') return;

    const allowedMimeTypes =
      fileType === '3d' || fileType === 'blank'
        ? this.ALLOWED_3D_TYPES
        : this.ALLOWED_2D_TYPES;

    const isNonStandardMime = ['.dxf', '.dwg'].includes(extension);
    if (
      file.mimetype &&
      !allowedMimeTypes.includes(file.mimetype) &&
      !isNonStandardMime
    ) {
      if (fileType === '2d') {
        throw new BadRequestException(
          `Invalid file type. Allowed types: ${allowedMimeTypes.join(', ')}`,
        );
      }
    }
  }

  private storedContentType(
    claimed: string | undefined,
    fileType: StoredFileType,
  ): string {
    const allowed =
      fileType === '2d'
        ? this.ALLOWED_2D_TYPES
        : fileType === '3d' || fileType === 'blank'
          ? this.ALLOWED_3D_TYPES
          : [];
    return claimed && allowed.includes(claimed) ? claimed : 'application/octet-stream';
  }

  private calculateChecksum(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  private generateStoragePath(
    userId: string,
    projectId: string,
    bomItemId: string,
    fileType: StoredFileType,
    originalName: string,
  ): string {
    const timestamp = Date.now();
    const sanitizedFilename = originalName.replace(/[^a-zA-Z0-9._-]/g, '_').toLowerCase();

    return `${userId}/${projectId}/bom-items/${bomItemId}/${fileType}/${timestamp}_${sanitizedFilename}`;
  }

  async uploadFile(
    file: UploadedFile,
    fileType: StoredFileType,
    userId: string,
    projectId: string,
    bomItemId: string,
  ): Promise<{
    storagePath: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    checksum: string;
  }> {
    this.validateFile(file, fileType);

    const checksum = this.calculateChecksum(file.buffer);

    const ext = '.' + (file.originalname.split('.').pop()?.toLowerCase() ?? '');
    const shouldCompress = ['.dxf', '.dwg'].includes(ext);
    const uploadBuffer = shouldCompress
      ? await gzipAsync(file.buffer, { level: 6 })
      : file.buffer;

    const storagePath =
      this.generateStoragePath(
        userId,
        projectId,
        bomItemId,
        fileType,
        file.originalname,
      ) + (shouldCompress ? '.gz' : '');

    try {
      await this.store.put(this.BUCKET_NAME, storagePath, uploadBuffer, {
        contentType: shouldCompress
          ? 'application/octet-stream'
          : this.storedContentType(file.mimetype, fileType),
        upsert: false,
      });

      return {
        storagePath,
        fileName: file.originalname,
        fileSize: file.size,
        mimeType: file.mimetype,
        checksum,
      };
    } catch (error) {
      throw new InternalServerErrorException(`File upload failed: ${error.message}`);
    }
  }

  async putDerived(
    storagePath: string,
    bytes: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.store.put(this.BUCKET_NAME, storagePath, bytes, {
      contentType,
      upsert: true,
    });
  }

  async getSignedUrl(storagePath: string, expiresIn: number = 3600): Promise<string> {
    try {
      return await this.store.signedGetUrl(this.BUCKET_NAME, storagePath, expiresIn);
    } catch (error) {
      this.logger.error(
        `Could not sign a download URL for ${storagePath}: ${error instanceof Error ? error.message : error}`,
      );
      throw new InternalServerErrorException('Failed to generate a download URL');
    }
  }

  async download(storagePath: string): Promise<Buffer | null> {
    return this.store.get(this.BUCKET_NAME, storagePath);
  }

  async listFiles(directoryPath: string): Promise<string[]> {
    try {
      return await this.store.list(this.BUCKET_NAME, directoryPath);
    } catch (error) {
      this.logger.warn(
        `Could not list ${directoryPath}: ${error instanceof Error ? error.message : error}`,
      );
      return [];
    }
  }

  async removeUnreferencedFiles(storagePaths: string[]): Promise<number> {
    const paths = [...new Set(storagePaths)];
    if (paths.length === 0) return 0;
    const { data, error } = await this.database.rpc('file_paths_in_use', {
      p_paths: paths,
    });
    if (error)
      throw new InternalServerErrorException(
        `Could not check which files are still in use: ${error.message}`,
      );
    const inUse = new Set((data ?? []) as string[]);
    const unreferenced = paths.filter((p) => !inUse.has(p));
    try {
      await this.store.remove(this.BUCKET_NAME, unreferenced);
    } catch (error) {
      throw new InternalServerErrorException(
        `Failed to delete files: ${error instanceof Error ? error.message : error}`,
      );
    }
    return unreferenced.length;
  }

  async deleteFile(storagePath: string): Promise<void> {
    try {
      await this.store.remove(this.BUCKET_NAME, [storagePath]);
    } catch (error) {
      throw new InternalServerErrorException(
        `File deletion failed: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}
