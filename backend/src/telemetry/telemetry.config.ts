export interface TelemetryConfig {
  endpoint: string;
  metricsEndpoint: string;
  serviceName: string;
  environment: string;
  samplerRatio: number;
  maxQueueSize: number;
  maxExportBatchSize: number;
  scheduledDelayMs: number;
  exportTimeoutMs: number;
  metricIntervalMs: number;
  shutdownTimeoutMs: number;
}

export interface TelemetryConfigResult {
  config: TelemetryConfig | null;
  warning?: string;
}

const DEFAULT_SAMPLER_RATIO = 0.1;

export function readTelemetryConfig(
  env: NodeJS.ProcessEnv = process.env,
): TelemetryConfigResult {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!endpoint) return { config: null };

  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new Error('not http(s)');
  } catch {
    return {
      config: null,
      warning:
        'OTEL_EXPORTER_OTLP_ENDPOINT is not an http(s) URL; telemetry is disabled.',
    };
  }

  const rawMetrics = env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT?.trim();
  let metricsEndpoint = `${endpoint.replace(/\/+$/, '')}/v1/metrics`;
  if (rawMetrics) {
    try {
      const url = new URL(rawMetrics);
      if (url.protocol !== 'http:' && url.protocol !== 'https:')
        throw new Error('not http(s)');
      metricsEndpoint = rawMetrics;
    } catch {
      return {
        config: null,
        warning:
          'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT is not an http(s) URL; telemetry is disabled.',
      };
    }
  }

  let samplerRatio = DEFAULT_SAMPLER_RATIO;
  const rawRatio = env.OTEL_TRACES_SAMPLER_ARG?.trim();
  if (rawRatio) {
    const parsed = Number(rawRatio);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      return {
        config: null,
        warning:
          'OTEL_TRACES_SAMPLER_ARG must be a number between 0 and 1; telemetry is disabled.',
      };
    }
    samplerRatio = parsed;
  }

  return {
    config: {
      endpoint: endpoint.replace(/\/+$/, ''),
      metricsEndpoint,
      serviceName: env.OTEL_SERVICE_NAME?.trim() || 'mithran-backend',
      environment: env.APP_ENV || env.NODE_ENV || 'development',
      samplerRatio,
      maxQueueSize: 2048,
      maxExportBatchSize: 512,
      scheduledDelayMs: 5_000,
      exportTimeoutMs: 5_000,
      metricIntervalMs: 30_000,
      shutdownTimeoutMs: 3_000,
    },
  };
}
