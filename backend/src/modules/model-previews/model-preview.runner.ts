import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import {
  classifyFailure,
  fileNameOf,
  meshPathFor,
  posterPathFor,
  UnpreparableModel,
  type ModelPreviewRow,
} from './model-preview';
import { ModelPreviewStore } from './model-preview.store';
import {
  drawModelPicture,
  type ModelPicture,
} from '../../common/model-picture/model-picture';
import { MeshError } from '../../common/model-picture/read-mesh';
import { onModelPreviewsChanged } from '../../common/model-preview-signal';
import { observeQueueDepth, recordJobDuration } from '../../telemetry/metrics';
import { FileStorageService } from '../bom-items/services/file-storage.service';
import {
  MeshTooLargeError,
  StepConverterService,
} from '../bom-items/services/step-converter.service';
import { stepHoldsNoShape } from '../cad-uploads/step-shape';

const POLL_MS = 30_000;
const FIRST_TICK_MS = 5_000;
const QUEUE = 'model_preview';

export function previewLanes(
  env: Record<string, string | undefined> = process.env,
): number {
  const lanes = Number(env.MODEL_PREVIEW_CONCURRENCY ?? 1);
  return Number.isInteger(lanes) && lanes >= 1 && lanes <= 4 ? lanes : 1;
}

@Injectable()
export class ModelPreviewRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ModelPreviewRunner.name);
  private readonly lanes = previewLanes();
  private timer?: NodeJS.Timeout;
  private firstTick?: NodeJS.Timeout;
  private stopListening?: () => void;
  private busy = false;
  private wakeRequested = false;

  constructor(
    private readonly store: ModelPreviewStore,
    private readonly files: FileStorageService,
    private readonly converter: StepConverterService,
  ) {}

  private get off(): boolean {
    return process.env.MODEL_PREVIEW_RUNNER === 'off';
  }

  onModuleInit(): void {
    observeQueueDepth([QUEUE], () => this.store.waitingCount());
    if (this.off) return;
    this.stopListening = onModelPreviewsChanged(() => {
      this.wake();
    });
    this.timer = setInterval(() => void this.tick(), POLL_MS);
    this.firstTick = setTimeout(() => void this.tick(), FIRST_TICK_MS);
    this.timer.unref();
    this.firstTick.unref();
  }

  onModuleDestroy(): void {
    this.stopListening?.();
    clearInterval(this.timer);
    clearTimeout(this.firstTick);
  }

  wake(): void {
    if (this.off) return;
    this.wakeRequested = true;
    void this.tick();
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      do {
        this.wakeRequested = false;
        await this.store.sync();
        await Promise.all(Array.from({ length: this.lanes }, () => this.drain()));
      } while (this.wakeRequested);
    } catch (error) {
      this.logger.error(
        `Model preview runner: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.busy = false;
    }
  }

  private async drain(): Promise<void> {
    while (await this.runNext()) {
      /* keep going while there is work */
    }
  }

  async runNext(): Promise<boolean> {
    const row = await this.store.claimNext();
    if (!row) return false;
    const started = process.hrtime.bigint();
    const seconds = () => Number(process.hrtime.bigint() - started) / 1e9;
    try {
      await this.prepare(row);
      this.record(seconds(), 'ok');
    } catch (error) {
      const failure = classifyFailure(error, row.attempts);
      this.logger.warn(
        `Model preview of ${row.source_path} ${failure.retryInSeconds === null ? 'failed' : `will be retried in ${failure.retryInSeconds} s`} (${failure.code}, attempt ${row.attempts}): ${failure.detail}`,
      );
      await this.store.fail(row.source_path, failure);
      this.record(seconds(), 'error');
    }
    return true;
  }

  private record(seconds: number, outcome: 'ok' | 'error'): void {
    try {
      recordJobDuration(seconds, QUEUE, outcome);
    } catch {
      // metrics are best effort
    }
  }

  private async prepare(row: ModelPreviewRow): Promise<void> {
    const startedAt = Date.now();
    const { mesh, meshPath } = await this.meshOf(row);
    const picture = await this.pictureOf(meshPath, mesh);
    let posterPath: string | null = null;
    if (picture) {
      posterPath = posterPathFor(row.source_path);
      await this.files.putDerived(posterPath, picture.poster, 'image/webp');
    }
    const mine = await this.store.finish(row.source_path, {
      meshPath,
      posterPath,
      thumbnail: picture?.thumbnail ?? null,
      triangles: picture?.triangles ?? null,
    });
    this.logger.log(
      mine
        ? `Model preview of ${row.source_path} ready in ${Date.now() - startedAt} ms${picture ? ` (${picture.triangles} triangles)` : ', without a picture'} (attempt ${row.attempts})`
        : `Model preview of ${row.source_path} was finished by another runner`,
    );
  }

  private async meshOf(
    row: ModelPreviewRow,
  ): Promise<{ mesh: Buffer; meshPath: string }> {
    const source = await this.files.download(row.source_path);
    if (!source)
      throw new UnpreparableModel(
        'source_missing',
        `Nothing is stored at ${row.source_path}.`,
      );
    if (row.kind === 'mesh') return { mesh: source, meshPath: row.source_path };
    if (stepHoldsNoShape(source.toString('latin1'))) {
      const lines = await this.store.markShapelessLines(row.source_path);
      throw new UnpreparableModel(
        'no_geometry',
        `The file holds no solid, shell or face${lines > 0 ? `: ${lines} BOM line(s) showing it are now specification lines` : ''}.`,
      );
    }
    let mesh: Buffer;
    try {
      mesh = await this.converter.convertStepToStl(source, fileNameOf(row.source_path));
    } catch (error) {
      if (error instanceof MeshTooLargeError)
        throw new UnpreparableModel('mesh_too_large', error.message);
      throw error;
    }
    const meshPath = meshPathFor(row.source_path);
    await this.files.putDerived(meshPath, mesh, 'model/stl');
    return { mesh, meshPath };
  }

  private async pictureOf(meshPath: string, mesh: Buffer): Promise<ModelPicture | null> {
    try {
      return await drawModelPicture(meshPath, mesh);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (error instanceof MeshError)
        this.logger.warn(`No picture of ${meshPath}: ${reason}`);
      else this.logger.error(`The picture of ${meshPath} could not be drawn: ${reason}`);
      return null;
    }
  }
}
