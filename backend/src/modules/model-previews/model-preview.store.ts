import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../../common/database/database.service';

import type { ModelPreviewRow, PreviewFailure } from './model-preview';

export const STALE_SECONDS = 900;
export const MAX_CLAIMS = 3;

@Injectable()
export class ModelPreviewStore {
  constructor(private readonly database: DatabaseService) {}

  private get admin() {
    return this.database.getPrivilegedClient(
      'model previews: the queue that prepares stored 3D models for viewing',
    );
  }

  async sync(): Promise<number> {
    const { data, error } = await this.admin.rpc('sync_model_previews');
    if (error) throw new Error(`could not sync model previews: ${error.message}`);
    return Number(data ?? 0);
  }

  async claimNext(): Promise<ModelPreviewRow | null> {
    const { data, error } = await this.admin.rpc('claim_next_model_preview', {
      p_stale_seconds: STALE_SECONDS,
      p_max_attempts: MAX_CLAIMS,
    });
    if (error) throw new Error(`could not claim a model preview: ${error.message}`);
    return (data as ModelPreviewRow[] | null)?.[0] ?? null;
  }

  async finish(
    sourcePath: string,
    made: {
      meshPath: string;
      posterPath: string | null;
      thumbnail: string | null;
      triangles: number | null;
    },
  ): Promise<boolean> {
    const { data, error } = await this.admin.rpc('finish_model_preview', {
      p_source_path: sourcePath,
      p_mesh_path: made.meshPath,
      p_poster_path: made.posterPath,
      p_thumbnail: made.thumbnail,
      p_triangles: made.triangles,
    });
    if (error) throw new Error(`could not finish the model preview: ${error.message}`);
    return data === true;
  }

  async fail(sourcePath: string, failure: PreviewFailure): Promise<void> {
    const { error } = await this.admin.rpc('fail_model_preview', {
      p_source_path: sourcePath,
      p_code: failure.code,
      p_detail: failure.detail,
      p_retry_in_seconds: failure.retryInSeconds,
    });
    if (error)
      throw new Error(`could not record the failed model preview: ${error.message}`);
  }

  async markShapelessLines(sourcePath: string): Promise<number> {
    const { data, error } = await this.admin.rpc('mark_shapeless_bom_lines', {
      p_source_path: sourcePath,
    });
    if (error)
      throw new Error(
        `could not mark the lines of a model with no shape: ${error.message}`,
      );
    return Number(data ?? 0);
  }

  async find(shownPath: string): Promise<ModelPreviewRow | null> {
    const bySource = await this.admin
      .from('model_previews')
      .select('*')
      .eq('source_path', shownPath)
      .limit(1);
    if (bySource.error)
      throw new Error(`could not read the model preview: ${bySource.error.message}`);
    const own = (bySource.data as ModelPreviewRow[] | null)?.[0];
    if (own) return own;
    const byMesh = await this.admin
      .from('model_previews')
      .select('*')
      .eq('mesh_path', shownPath)
      .order('created_at')
      .limit(1);
    if (byMesh.error)
      throw new Error(`could not read the model preview: ${byMesh.error.message}`);
    return (byMesh.data as ModelPreviewRow[] | null)?.[0] ?? null;
  }

  async request(
    shownPath: string,
    organizationId: string | null,
    retry: boolean,
  ): Promise<ModelPreviewRow | null> {
    const { data, error } = await this.admin.rpc('request_model_preview', {
      p_path: shownPath,
      p_organization_id: organizationId,
      p_retry: retry,
    });
    if (error) throw new Error(`could not request the model preview: ${error.message}`);
    return (data as ModelPreviewRow[] | null)?.[0] ?? null;
  }

  async waitingCount(): Promise<number | null> {
    const { count, error } = await this.admin
      .from('model_previews')
      .select('source_path', { count: 'exact', head: true })
      .in('status', ['queued', 'running']);
    return error ? null : (count ?? 0);
  }
}
