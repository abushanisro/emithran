import { createHash } from 'crypto';

import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';

import { FileStorageService } from './file-storage.service';
import { StepConverterService } from './step-converter.service';
import {
  type ConvertedFile,
  FORMAT_NAMES,
  convertToStep,
  convertedFile,
} from '../../../common/cad-conversion/convert-to-step';
import { partOfAssemblyFile } from '../../../common/cad-conversion/part-of-assembly';
import { DEFAULT_CAD_ENGINE_URL } from '../../../common/engine-urls';
import { convertibleFormatOf } from '../../cad-uploads/check-upload';

export interface ModelFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface StoredModel {
  file3dPath: string;
  fileStepPath?: string;
}

export interface ModelAsStep {
  name: string;
  buffer: Buffer;
  converted?: ConvertedFile;
}

const REMEMBERED = 6;
const REMEMBERED_MS = 15 * 60 * 1000;

@Injectable()
export class PartModelFileService {
  private readonly logger = new Logger(PartModelFileService.name);
  private readonly engineUrl = process.env.CAD_ENGINE_URL || DEFAULT_CAD_ENGINE_URL;
  private readonly engineKey = process.env.CAD_ENGINE_API_KEY || '';
  private readonly remembered = new Map<
    string,
    { at: number; made: Promise<ModelAsStep> }
  >();

  constructor(
    private readonly files: FileStorageService,
    private readonly converter: StepConverterService,
  ) {}

  isAnalysable(fileName: string): boolean {
    return this.converter.isStepFile(fileName) || convertibleFormatOf(fileName) !== null;
  }

  analysableExtensions(): string[] {
    return [...this.converter.getSupportedExtensions(), 'x_t', 'x_b', 'stl'];
  }

  asStep(file: Pick<ModelFile, 'originalname' | 'buffer'>): Promise<ModelAsStep> {
    const format = convertibleFormatOf(file.originalname);
    if (!format) return Promise.resolve({ name: file.originalname, buffer: file.buffer });
    const key = `${format}:${createHash('sha256').update(file.buffer).digest('hex')}`;
    const now = Date.now();
    for (const [old, entry] of this.remembered)
      if (now - entry.at > REMEMBERED_MS) this.remembered.delete(old);
    const known = this.remembered.get(key);
    if (known)
      return known.made.then((made) => ({
        ...made,
        name: stepNameOf(file.originalname),
      }));

    const made = convertToStep(
      this.engineUrl,
      this.engineKey,
      file.originalname,
      file.buffer,
      format,
    ).then((result): ModelAsStep => {
      if (result.kind === 'no_reader') {
        throw new UnprocessableEntityException(
          `${file.originalname} is ${format === 'stl' ? 'an STL mesh' : 'a Parasolid file'}, and this installation's CAD engine cannot read one yet. Export the part as STEP (AP242) and upload that.`,
        );
      }
      if (result.kind === 'refused')
        throw new UnprocessableEntityException(
          `${file.originalname} could not be converted from ${FORMAT_NAMES[format]}: ${result.reason}`,
        );
      const converted = convertedFile(file.originalname, format, result.report);
      this.logger.log(
        `Converted ${file.originalname} from ${FORMAT_NAMES[format]} to STEP (${converted.faces ?? '?'} faces, ${(result.bytes.length / 1024).toFixed(0)} KB)`,
      );
      return { name: stepNameOf(file.originalname), buffer: result.bytes, converted };
    });
    this.remembered.set(key, { at: now, made });
    made.catch(() => this.remembered.delete(key));
    while (this.remembered.size > REMEMBERED)
      this.remembered.delete(this.remembered.keys().next().value as string);
    return made;
  }

  partOfAssembly(fileName: string, bytes: Buffer): ReturnType<typeof partOfAssemblyFile> {
    return partOfAssemblyFile(this.engineUrl, this.engineKey, fileName, bytes);
  }

  async store(
    file: ModelFile,
    userId: string,
    projectId: string,
    bomItemId: string,
  ): Promise<StoredModel> {
    if (convertibleFormatOf(file.originalname)) {
      const step = await this.asStep(file);
      const stored = await this.files.uploadFile(
        {
          ...file,
          originalname: step.name,
          mimetype: 'application/step',
          size: step.buffer.length,
          buffer: step.buffer,
        },
        '3d',
        userId,
        projectId,
        bomItemId,
      );
      return { file3dPath: stored.storagePath, fileStepPath: stored.storagePath };
    }
    const original = await this.files.uploadFile(
      file,
      '3d',
      userId,
      projectId,
      bomItemId,
    );
    if (!this.converter.isStepFile(file.originalname))
      return { file3dPath: original.storagePath };
    return { file3dPath: original.storagePath, fileStepPath: original.storagePath };
  }
}

function stepNameOf(fileName: string): string {
  return `${fileName.replace(/\.[^./\\]+$/, '')}.step`;
}
