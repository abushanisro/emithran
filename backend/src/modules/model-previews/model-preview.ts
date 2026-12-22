import { isAxiosError } from 'axios';

export type PreviewKind = 'cad' | 'mesh';

const KIND_BY_EXTENSION: Partial<Record<string, PreviewKind>> = {
  step: 'cad',
  stp: 'cad',
  iges: 'cad',
  igs: 'cad',
  stl: 'mesh',
  obj: 'mesh',
};

export function previewKindOf(path: string | null | undefined): PreviewKind | null {
  const extension = /\.([A-Za-z0-9]+)$/.exec(path ?? '')?.[1]?.toLowerCase();
  return (extension ? KIND_BY_EXTENSION[extension] : undefined) ?? null;
}

const withoutExtension = (path: string): string => path.replace(/\.[A-Za-z0-9]+$/, '');

export const meshPathFor = (sourcePath: string): string =>
  `${withoutExtension(sourcePath)}.stl`;
export const posterPathFor = (sourcePath: string): string =>
  `${withoutExtension(sourcePath)}.poster.webp`;
export const fileNameOf = (path: string): string =>
  (path.split('/').pop() ?? path).replace(/^\d+_/, '');

export interface ModelPreviewRow {
  source_path: string;
  organization_id: string | null;
  kind: PreviewKind;
  status: 'queued' | 'running' | 'ready' | 'failed';
  attempts: number;
  run_after: string;
  requested_at: string | null;
  mesh_path: string | null;
  poster_path: string | null;
  thumbnail: string | null;
  triangles: number | null;
  error_code: string | null;
  error_detail: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface PreviewFailure {
  code: PreviewFailureCode;
  detail: string;
  retryInSeconds: number | null;
}

export type PreviewFailureCode =
  | 'no_geometry'
  | 'engine_rejected'
  | 'source_missing'
  | 'mesh_too_large'
  | 'conversion_timeout'
  | 'service_unavailable'
  | 'worker_crashed';

export class UnpreparableModel extends Error {
  constructor(
    readonly code: Extract<
      PreviewFailureCode,
      'no_geometry' | 'source_missing' | 'mesh_too_large'
    >,
    message: string,
  ) {
    super(message);
  }
}

const FILE_PROBLEM_STATUSES = new Set([400, 413, 415, 422]);
export const MAX_TIMEOUT_ATTEMPTS = 3;
export const MAX_SERVICE_ATTEMPTS = 8;
const FIRST_RETRY_SECONDS = 30;
const LONGEST_RETRY_SECONDS = 900;

export const retryDelaySeconds = (attempts: number): number =>
  Math.min(LONGEST_RETRY_SECONDS, FIRST_RETRY_SECONDS * 2 ** Math.max(0, attempts - 1));

function engineDetail(data: unknown): string | undefined {
  try {
    const body = (
      Buffer.isBuffer(data) || data instanceof ArrayBuffer
        ? JSON.parse(Buffer.from(data as ArrayBuffer).toString('utf8'))
        : data
    ) as { detail?: unknown; error?: unknown } | null;
    const detail = body?.detail ?? body?.error;
    return typeof detail === 'string' ? detail : undefined;
  } catch {
    return undefined;
  }
}

export function classifyFailure(error: unknown, attempts: number): PreviewFailure {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 400);
  if (error instanceof UnpreparableModel)
    return { code: error.code, detail: message, retryInSeconds: null };
  if (isAxiosError(error)) {
    const status = error.response?.status;
    if (status && FILE_PROBLEM_STATUSES.has(status)) {
      const detail = engineDetail(error.response?.data);
      if (detail && /no solid geometry/i.test(detail))
        return {
          code: 'no_geometry',
          detail: detail.slice(0, 400),
          retryInSeconds: null,
        };
      return {
        code: 'engine_rejected',
        detail: (
          engineDetail(error.response?.data) ?? `The CAD engine answered ${status}.`
        ).slice(0, 400),
        retryInSeconds: null,
      };
    }
    if (
      error.code === 'ECONNABORTED' ||
      error.code === 'ETIMEDOUT' ||
      /timeout/i.test(error.message)
    ) {
      return {
        code: 'conversion_timeout',
        detail: message,
        retryInSeconds:
          attempts < MAX_TIMEOUT_ATTEMPTS ? retryDelaySeconds(attempts) : null,
      };
    }
  }
  return {
    code: 'service_unavailable',
    detail: message,
    retryInSeconds: attempts < MAX_SERVICE_ATTEMPTS ? retryDelaySeconds(attempts) : null,
  };
}

const FAILURE_MESSAGES: Partial<Record<string, string>> &
  Record<PreviewFailureCode, string> = {
  no_geometry:
    'This entry has no 3D shape: it is a specification or a note listed in the assembly (a name only), or an empty file. Add its 2D document (PDF) to keep it with this entry.',
  engine_rejected:
    'This file could not be read as a 3D model. Check that it opens in your CAD system, export it again as STEP, and upload it.',
  source_missing: 'The model file is no longer in storage. Upload it again.',
  mesh_too_large:
    'This model is too detailed to show in the browser. Download it to open it in your CAD system.',
  conversion_timeout:
    'This model took too long to prepare for viewing. Try again, or download it to open it in your CAD system.',
  service_unavailable:
    'The 3D service is unavailable right now. The model is prepared by itself as soon as it is back.',
  worker_crashed:
    'Preparing this model stopped unexpectedly. Try again, or download it to open it in your CAD system.',
};

export const failureMessage = (code: string | null): string =>
  FAILURE_MESSAGES[code ?? ''] ?? 'This model could not be prepared for viewing.';

export type PreviewStatus = 'none' | 'preparing' | 'ready' | 'failed';

export interface PreviewState {
  status: PreviewStatus;
  meshPath?: string;
  posterPath?: string;
  message?: string;
  noShape?: boolean;
}

export function previewStateOf(
  shownPath: string | null | undefined,
  row: ModelPreviewRow | null,
): PreviewState {
  const kind = previewKindOf(shownPath);
  if (!shownPath || !kind) return { status: 'none' };
  const poster =
    row?.status === 'ready' && row.poster_path ? { posterPath: row.poster_path } : {};
  if (kind === 'mesh') return { status: 'ready', meshPath: shownPath, ...poster };
  if (row?.status === 'ready' && row.mesh_path)
    return { status: 'ready', meshPath: row.mesh_path, ...poster };
  if (row?.status === 'failed')
    return {
      status: 'failed',
      message: failureMessage(row.error_code),
      ...(row.error_code === 'no_geometry' ? { noShape: true } : {}),
    };
  return { status: 'preparing' };
}

const REQUEST_FRESH_MS = 15_000;

export function needsRequest(row: ModelPreviewRow | null, now: number): boolean {
  if (!row) return true;
  if (row.status === 'failed') return true;
  if (row.status !== 'queued') return false;
  return !row.requested_at || now - Date.parse(row.requested_at) > REQUEST_FRESH_MS;
}
