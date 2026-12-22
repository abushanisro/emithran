import { metrics, type Attributes } from '@opentelemetry/api';

import { withTimeout } from '../common/async/with-timeout';

export const METRIC_LABEL_KEYS = [
  'http.request.method',
  'http.route',
  'emithran.status_class',
  'emithran.operation',
  'emithran.outcome',
  'emithran.queue',
  'emithran.privileged_site',
  'server.address',
  'http.response.status_code',
  'error.type',
  'network.protocol.version',
  'url.scheme',
] as const;

export type StatusClass = '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | 'aborted';
export type CostingOperation = 'cost_summary' | 'route_comparison';
export type Outcome = 'ok' | 'error';
export type CadUploadOutcome = Outcome | 'retry';

const SCOPE = 'emithran.backend';

const HTTP_BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];
const COSTING_BUCKETS = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300];
const JOB_BUCKETS = [1, 5, 10, 30, 60, 120, 300, 600, 1800];

let instruments: ReturnType<typeof createInstruments> | undefined;
let queueDepthRegistered = false;

function createInstruments() {
  const meter = metrics.getMeter(SCOPE);
  return {
    httpServerDuration: meter.createHistogram('emithran.http.server.duration', {
      unit: 's',
      description:
        'Inbound HTTP request duration by route template, method and status class',
      advice: { explicitBucketBoundaries: HTTP_BUCKETS },
    }),
    httpActive: meter.createUpDownCounter('emithran.http.server.active_requests', {
      unit: '{request}',
      description: 'Inbound HTTP requests currently being handled',
    }),
    costingDuration: meter.createHistogram('emithran.costing.duration', {
      unit: 's',
      description: 'Duration of the costing paths (cost summary, route comparison)',
      advice: { explicitBucketBoundaries: COSTING_BUCKETS },
    }),
    jobDuration: meter.createHistogram('emithran.job.duration', {
      unit: 's',
      description: 'Duration of one background job attempt by queue and outcome',
      advice: { explicitBucketBoundaries: JOB_BUCKETS },
    }),
    cadUploadDuration: meter.createHistogram('emithran.cad_upload.duration', {
      unit: 's',
      description:
        'Duration of one CAD upload processing attempt (STEP/ZIP to BOM items) by outcome',
      advice: { explicitBucketBoundaries: JOB_BUCKETS },
    }),
    httpRejections: meter.createCounter('emithran.http.server.rejections', {
      unit: '{request}',
      description:
        'Requests refused for size (413) or rate (429), by route template, method and status code',
    }),
    privilegedClientCalls: meter.createCounter('emithran.privileged_client.calls', {
      unit: '{call}',
      description:
        'Privileged (RLS-bypassing) database clients handed out, by call-site category',
    }),
  };
}

const get = () => (instruments ??= createInstruments());

export function resetMetricInstruments(): void {
  instruments = undefined;
}

export function statusClassOf(statusCode: number): StatusClass {
  if (statusCode >= 500) return '5xx';
  if (statusCode >= 400) return '4xx';
  if (statusCode >= 300) return '3xx';
  if (statusCode >= 200) return '2xx';
  return '1xx';
}

const KNOWN_METHODS = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'OPTIONS',
]);

export function recordHttpServerDuration(
  seconds: number,
  method: string,
  route: string,
  statusClass: StatusClass,
): void {
  const attributes: Attributes = {
    'http.request.method': KNOWN_METHODS.has(method) ? method : '_OTHER',
    'http.route': route,
    'emithran.status_class': statusClass,
  };
  get().httpServerDuration.record(seconds, attributes);
}

export function recordCostingDuration(
  seconds: number,
  operation: CostingOperation,
  outcome: Outcome,
): void {
  get().costingDuration.record(seconds, {
    'emithran.operation': operation,
    'emithran.outcome': outcome,
  });
}

export function recordJobDuration(
  seconds: number,
  queue: string,
  outcome: Outcome,
): void {
  get().jobDuration.record(seconds, {
    'emithran.queue': queue,
    'emithran.outcome': outcome,
  });
}

export function addActiveHttpRequests(delta: 1 | -1): void {
  get().httpActive.add(delta);
}

export function recordCadUploadDuration(
  seconds: number,
  outcome: CadUploadOutcome,
): void {
  get().cadUploadDuration.record(seconds, { 'emithran.outcome': outcome });
}

export type RejectionStatus = 413 | 429;

export function recordHttpRejection(
  method: string,
  route: string,
  status: RejectionStatus,
): void {
  get().httpRejections.add(1, {
    'http.request.method': KNOWN_METHODS.has(method) ? method : '_OTHER',
    'http.route': route,
    'http.response.status_code': status,
  });
}

export function privilegedSite(reason: string): string {
  const category = reason
    .split(':', 1)[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 -]+/g, '')
    .slice(0, 40)
    .trim();
  return category || 'unspecified';
}

export function recordPrivilegedClientCall(site: string): void {
  try {
    get().privilegedClientCalls.add(1, { 'emithran.privileged_site': site });
  } catch {
    // Recording a metric must never break the caller.
  }
}

const DEPTH_READ_TIMEOUT_MS = 2_000;

const depthReaders = new Map<string, (queue: string) => Promise<number | null>>();

export function observeQueueDepth(
  queues: readonly string[],
  read: (queue: string) => Promise<number | null>,
): void {
  for (const queue of queues) depthReaders.set(queue, read);
  if (queueDepthRegistered) return;
  queueDepthRegistered = true;
  const gauge = metrics
    .getMeter(SCOPE)
    .createObservableGauge('emithran.job.queue.depth', {
      description: 'Background jobs waiting to run, by queue',
    });
  gauge.addCallback(async (result) => {
    await Promise.all(
      [...depthReaders].map(async ([queue, read]) => {
        try {
          const depth = await withTimeout(
            read(queue),
            DEPTH_READ_TIMEOUT_MS,
            'queue depth',
          );
          if (depth !== null) result.observe(depth, { 'emithran.queue': queue });
        } catch {
          // skip this queue for this interval
        }
      }),
    );
  });
}
