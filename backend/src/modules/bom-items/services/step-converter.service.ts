import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAxiosError } from 'axios';
import FormData from 'form-data';

import { DEFAULT_CAD_ENGINE_URL } from '../../../common/engine-urls';
import { cadEngineHttp } from '../../../common/resilience/engine-http';

export const MAX_MESH_BYTES = 100 * 1024 * 1024;
const CONVERSION_TIMEOUT_MS = 300_000;

export class MeshTooLargeError extends Error {}

@Injectable()
export class StepConverterService {
  private readonly logger = new Logger(StepConverterService.name);
  private readonly cadEngineUrl: string;
  private readonly cadEngineApiKey: string;

  constructor(private configService: ConfigService) {
    this.cadEngineUrl = this.configService.get<string>(
      'CAD_ENGINE_URL',
      DEFAULT_CAD_ENGINE_URL,
    );
    this.cadEngineApiKey = this.configService.get<string>('CAD_ENGINE_API_KEY', '');
  }

  async convertStepToStl(stepFileBuffer: Buffer, filename: string): Promise<Buffer> {
    const formData = new FormData();
    formData.append('file', stepFileBuffer, {
      filename,
      contentType: 'application/octet-stream',
    });
    try {
      const response = await cadEngineHttp.post(
        `${this.cadEngineUrl}/convert/step-to-stl`,
        formData,
        {
          headers: {
            ...formData.getHeaders(),
            ...(this.cadEngineApiKey && { 'X-API-Key': this.cadEngineApiKey }),
          },
          responseType: 'arraybuffer',
          timeout: CONVERSION_TIMEOUT_MS,
          maxContentLength: MAX_MESH_BYTES,
          maxBodyLength: Infinity,
        },
      );
      const mesh = Buffer.from(response.data);
      this.logger.log(
        `Converted ${filename} to a mesh of ${(mesh.length / 1024 / 1024).toFixed(2)} MB`,
      );
      return mesh;
    } catch (error) {
      if (
        isAxiosError(error) &&
        !error.response &&
        /maxContentLength/i.test(error.message)
      ) {
        throw new MeshTooLargeError(
          `The mesh of ${filename} is larger than ${MAX_MESH_BYTES / 1024 / 1024} MB.`,
        );
      }
      throw error;
    }
  }

  static readonly ANALYSABLE_EXTENSIONS: readonly string[] = ['step', 'stp'];

  isStepFile(filename: string): boolean {
    const ext = filename.toLowerCase().split('.').pop();
    return StepConverterService.ANALYSABLE_EXTENSIONS.includes(ext ?? '');
  }

  getSupportedExtensions(): string[] {
    return [...StepConverterService.ANALYSABLE_EXTENSIONS];
  }
}
