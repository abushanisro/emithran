import { Injectable } from '@nestjs/common';

import {
  fileNameOf,
  needsRequest,
  previewStateOf,
  type PreviewStatus,
} from './model-preview';
import { ModelPreviewRunner } from './model-preview.runner';
import { ModelPreviewStore } from './model-preview.store';
import { BOMItemsService } from '../bom-items/bom-items.service';
import { FileStorageService } from '../bom-items/services/file-storage.service';
import {
  SIGNED_URL_TTL_SEC,
  getReusableSignedUrl,
  rememberSignedUrl,
} from '../bom-items/services/signed-url-cache';

export interface ModelPreview {
  status: PreviewStatus;
  modelUrl?: string;
  fileName?: string;
  posterUrl?: string;
  message?: string;
  noShape?: boolean;
}

export interface ModelView {
  id: string;
  file3dPath: string | null;
  fileStepPath: string | null;
  thumbnailUrl: string | null;
}

export interface PreviewCaller {
  userId: string;
  token: string;
}

@Injectable()
export class ModelPreviewsService {
  constructor(
    private readonly bomItems: BOMItemsService,
    private readonly files: FileStorageService,
    private readonly store: ModelPreviewStore,
    private readonly runner: ModelPreviewRunner,
  ) {}

  async of(
    bomItemId: string,
    caller: PreviewCaller,
    retry = false,
  ): Promise<ModelPreview> {
    const { file3dPath, organizationId } = await this.bomItems.findShownModel(
      bomItemId,
      caller.token,
    );
    return this.ofFile(file3dPath, organizationId, caller.userId, retry);
  }

  async ofFile(
    file3dPath: string | null | undefined,
    organizationId: string | null,
    userId: string,
    retry = false,
  ): Promise<ModelPreview> {
    if (!file3dPath) return { status: 'none' };

    let row = await this.store.find(file3dPath);
    if (retry || needsRequest(row, Date.now())) {
      const requested = await this.store.request(file3dPath, organizationId, retry);
      if (requested?.status === 'queued') this.runner.wake();
      row = requested ?? row;
    }

    const state = previewStateOf(file3dPath, row);
    if (state.status !== 'ready' || !state.meshPath) {
      return {
        status: state.status,
        ...(state.message ? { message: state.message } : {}),
        ...(state.noShape ? { noShape: true } : {}),
      };
    }
    const [modelUrl, posterUrl] = await Promise.all([
      this.link(userId, state.meshPath),
      state.posterPath
        ? this.link(userId, state.posterPath).catch(() => undefined)
        : undefined,
    ]);
    return {
      status: 'ready',
      modelUrl,
      fileName: fileNameOf(state.meshPath),
      ...(posterUrl ? { posterUrl } : {}),
    };
  }

  views(bomItemIds: string[], caller: PreviewCaller): Promise<ModelView[]> {
    return this.bomItems.findModelViews(bomItemIds, caller.token);
  }

  private async link(userId: string, path: string): Promise<string> {
    const cacheKey = `${userId}:${path}`;
    const reused = getReusableSignedUrl(cacheKey);
    if (reused) return reused;
    const url = await this.files.getSignedUrl(path, SIGNED_URL_TTL_SEC);
    rememberSignedUrl(cacheKey, url, SIGNED_URL_TTL_SEC);
    return url;
  }
}
