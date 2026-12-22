const MB = 1024 * 1024;

export interface HttpServerLimits {
  requestTimeoutMs: number;
  headersTimeoutMs: number;
  keepAliveTimeoutMs: number;
  maxHeadersCount: number;
}

export interface XlsxLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxMediaEntryBytes: number;
  maxExpandedBytes: number;
  maxRatio: number;
}

export interface HeavyWorkLimits {
  maxConcurrent: number;
  maxPerTenant: number;
  workerHeapMb: number;
  timeoutMs: number;
  retryAfterSeconds: number;
}

export interface AnalysisJobLimits {
  maxConcurrent: number;
  maxPerTenant: number;
  retryAfterSeconds: number;
}

export interface ResourceLimits {
  http: HttpServerLimits;
  archiveMaxExpandedBytes: number;
  xlsx: XlsxLimits;
  heavyWork: HeavyWorkLimits;
  analysisJobs: AnalysisJobLimits;
  multipartTotalBytes: number;
}

type Env = Record<string, string | undefined>;

function whole(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `CONFIGURATION ERROR: ${name}=${raw} must be a whole number from ${min} to ${max} (default ${fallback}).`,
    );
  }
  return value;
}

export function readResourceLimits(env: Env): ResourceLimits {
  const http: HttpServerLimits = {
    requestTimeoutMs: whole(env, 'HTTP_REQUEST_TIMEOUT_MS', 300_000, 1_000, 3_600_000),
    headersTimeoutMs: whole(env, 'HTTP_HEADERS_TIMEOUT_MS', 20_000, 1_000, 300_000),
    keepAliveTimeoutMs: whole(env, 'HTTP_KEEP_ALIVE_TIMEOUT_MS', 5_000, 1_000, 300_000),
    maxHeadersCount: whole(env, 'HTTP_MAX_HEADERS_COUNT', 100, 20, 2_000),
  };
  if (http.headersTimeoutMs > http.requestTimeoutMs) {
    throw new Error(
      'CONFIGURATION ERROR: HTTP_HEADERS_TIMEOUT_MS must not exceed HTTP_REQUEST_TIMEOUT_MS.',
    );
  }
  const xlsx: XlsxLimits = {
    maxEntries: whole(env, 'XLSX_MAX_ENTRIES', 5_000, 10, 100_000),
    maxEntryBytes: whole(env, 'XLSX_MAX_ENTRY_MB', 20, 1, 500) * MB,
    maxMediaEntryBytes: whole(env, 'XLSX_MAX_MEDIA_ENTRY_MB', 5, 1, 500) * MB,
    maxExpandedBytes: whole(env, 'XLSX_MAX_EXPANDED_MB', 50, 1, 1_000) * MB,
    maxRatio: whole(env, 'XLSX_MAX_RATIO', 100, 2, 10_000),
  };
  return {
    http,
    analysisJobs: {
      maxConcurrent: whole(env, 'ANALYSIS_JOBS_MAX_CONCURRENT', 24, 1, 512),
      maxPerTenant: whole(env, 'ANALYSIS_JOBS_MAX_PER_TENANT', 8, 1, 512),
      retryAfterSeconds: whole(env, 'ANALYSIS_JOBS_RETRY_AFTER_SECONDS', 10, 1, 3_600),
    },
    multipartTotalBytes:
      whole(
        env,
        'MULTIPART_MAX_TOTAL_MB',
        Math.max(1, Math.round(Number(env.MAX_UPLOAD_MB ?? 50) || 50)) * 4,
        1,
        4_096,
      ) * MB,
    archiveMaxExpandedBytes: whole(env, 'ARCHIVE_MAX_EXPANDED_MB', 256, 1, 4_096) * MB,
    xlsx,
    heavyWork: {
      maxConcurrent: whole(env, 'HEAVY_WORK_MAX_CONCURRENT', 2, 1, 64),
      maxPerTenant: whole(env, 'HEAVY_WORK_MAX_PER_TENANT', 1, 1, 64),
      workerHeapMb: whole(env, 'HEAVY_WORK_WORKER_HEAP_MB', 256, 32, 8_192),
      timeoutMs: whole(env, 'HEAVY_WORK_TIMEOUT_MS', 60_000, 1_000, 900_000),
      retryAfterSeconds: whole(env, 'HEAVY_WORK_RETRY_AFTER_SECONDS', 5, 1, 3_600),
    },
  };
}

export const RESOURCE_LIMITS: ResourceLimits = readResourceLimits(process.env);
