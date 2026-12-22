import { diag, DiagLogLevel, type DiagLogger } from '@opentelemetry/api';
import type { IMetricReader } from '@opentelemetry/sdk-metrics';
import type { SpanExporter } from '@opentelemetry/sdk-trace';

import { setTelemetryActive } from './telemetry-state';
import { readTelemetryConfig, type TelemetryConfig } from './telemetry.config';
import { METRIC_LABEL_KEYS } from './metrics';
import { routeTemplate } from './http-metrics.middleware';
import { RemoteParentRatioSampler } from './remote-parent-ratio-sampler';

export interface TelemetryHandle {
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

export interface StartOptions {
  env?: NodeJS.ProcessEnv;
  traceExporter?: SpanExporter;
  metricReader?: IMetricReader;
}

export function summarizeDiagMessage(raw: string): string {
  let text = String(raw);
  try {
    const parsed = JSON.parse(text) as { name?: string; message?: string };
    if (parsed && typeof parsed === 'object')
      text = [parsed.name, parsed.message].filter(Boolean).join(': ') || text;
  } catch {
    // not JSON: use as is
  }
  return text.split('\n')[0].slice(0, 200);
}

class RateLimitedDiagLogger implements DiagLogger {
  private suppressed = 0;
  private lastPrintedAt = 0;

  constructor(
    private readonly intervalMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private report(raw: string): void {
    const message = summarizeDiagMessage(raw);
    const at = this.now();
    if (at - this.lastPrintedAt < this.intervalMs) {
      this.suppressed += 1;
      return;
    }
    const more =
      this.suppressed > 0 ? ` (+${this.suppressed} similar in the last interval)` : '';
    this.suppressed = 0;
    this.lastPrintedAt = at;
    console.warn(`[telemetry] ${message}${more}`);
  }

  error = (message: string): void => this.report(message);
  warn = (message: string): void => this.report(message);
  info = (): void => undefined;
  debug = (): void => undefined;
  verbose = (): void => undefined;
}

export { RateLimitedDiagLogger };

export function startTelemetry(options: StartOptions = {}): TelemetryHandle | null {
  const { config, warning } = readTelemetryConfig(options.env ?? process.env);
  if (warning) console.warn(`[telemetry] ${warning}`);
  if (!config) return null;

  try {
    return startSdk(config, options);
  } catch (error) {
    console.warn(
      `[telemetry] failed to start (${error instanceof Error ? error.name : 'error'}); running without telemetry.`,
    );
    setTelemetryActive(false);
    return null;
  }
}

function startSdk(config: TelemetryConfig, options: StartOptions): TelemetryHandle {
  /* eslint-disable @typescript-eslint/no-require-imports -- loaded here, not at module top, so a disabled
     telemetry never loads the SDK. */
  const { NodeSDK } =
    require('@opentelemetry/sdk-node') as typeof import('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } =
    require('@opentelemetry/exporter-trace-otlp-http') as typeof import('@opentelemetry/exporter-trace-otlp-http');
  const { OTLPMetricExporter } =
    require('@opentelemetry/exporter-metrics-otlp-http') as typeof import('@opentelemetry/exporter-metrics-otlp-http');
  const { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } =
    require('@opentelemetry/sdk-trace') as typeof import('@opentelemetry/sdk-trace');
  const {
    PeriodicExportingMetricReader,
    AggregationType,
    createAllowListAttributesProcessor,
  } =
    require('@opentelemetry/sdk-metrics') as typeof import('@opentelemetry/sdk-metrics');
  const { resourceFromAttributes, envDetector } =
    require('@opentelemetry/resources') as typeof import('@opentelemetry/resources');
  const { W3CTraceContextPropagator } =
    require('@opentelemetry/core') as typeof import('@opentelemetry/core');
  const { HttpInstrumentation } =
    require('@opentelemetry/instrumentation-http') as typeof import('@opentelemetry/instrumentation-http');
  const { UndiciInstrumentation } =
    require('@opentelemetry/instrumentation-undici') as typeof import('@opentelemetry/instrumentation-undici');
  const { NestInstrumentation } =
    require('@opentelemetry/instrumentation-nestjs-core') as typeof import('@opentelemetry/instrumentation-nestjs-core');
  const { AllowListSpanProcessor } =
    require('./allow-list-span-processor') as typeof import('./allow-list-span-processor');
  /* eslint-enable @typescript-eslint/no-require-imports */

  diag.setLogger(new RateLimitedDiagLogger(), DiagLogLevel.WARN);

  const exporterLimits = { timeoutMillis: config.exportTimeoutMs, concurrencyLimit: 4 };
  const traceExporter =
    options.traceExporter ??
    new OTLPTraceExporter({ url: `${config.endpoint}/v1/traces`, ...exporterLimits });
  const metricReader =
    options.metricReader ??
    new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({
        url: config.metricsEndpoint,
        ...exporterLimits,
      }),
      exportIntervalMillis: config.metricIntervalMs,
      exportTimeoutMillis: config.exportTimeoutMs,
    });

  const isProbe = (url: string | undefined): boolean =>
    /^\/(ping|api\/health)(\/|\?|$)/.test(url ?? '') || url === '/';

  const batchProcessor = new BatchSpanProcessor({
    exporter: traceExporter,
    maxQueueSize: config.maxQueueSize,
    maxExportBatchSize: config.maxExportBatchSize,
    scheduledDelayMillis: config.scheduledDelayMs,
    exportTimeoutMillis: config.exportTimeoutMs,
  });

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      'service.name': config.serviceName,
      'deployment.environment.name': config.environment,
    }),
    resourceDetectors: [envDetector],
    sampler: (() => {
      const local = new TraceIdRatioBasedSampler(config.samplerRatio);
      return new RemoteParentRatioSampler(
        config.samplerRatio,
        new ParentBasedSampler({ root: local }),
      );
    })(),
    spanProcessors: [new AllowListSpanProcessor(batchProcessor)],
    metricReaders: [metricReader],
    views: [
      {
        instrumentName: 'http.server.request.duration',
        aggregation: { type: AggregationType.DROP },
      },
      {
        instrumentName: 'http.client.request.duration',
        attributesProcessors: [
          createAllowListAttributesProcessor([...METRIC_LABEL_KEYS]),
        ],
      },
    ],
    textMapPropagator: new W3CTraceContextPropagator(),
    instrumentations: [
      new HttpInstrumentation({
        requireParentforOutgoingSpans: true,
        ignoreIncomingRequestHook: (request) => isProbe(request.url),
        applyCustomAttributesOnSpan: (span, request) => {
          const route = routeTemplate(request as { route?: { path?: unknown } });
          if (route === 'unmatched') return;
          span.setAttribute('http.route', route);
          span.updateName(
            `${(request as { method?: string }).method ?? 'HTTP'} ${route}`,
          );
        },
      }),
      new UndiciInstrumentation({ requireParentforSpans: true }),
      new NestInstrumentation(),
    ],
  });
  sdk.start();
  setTelemetryActive(true);

  let stopping: Promise<void> | undefined;
  return {
    flush: async () => {
      await Promise.allSettled([batchProcessor.forceFlush(), metricReader.forceFlush()]);
    },
    shutdown: () => {
      stopping ??= new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, config.shutdownTimeoutMs);
        timer.unref();
        sdk
          .shutdown()
          .catch(() =>
            diag.warn(
              'telemetry shutdown did not complete cleanly; buffered data was dropped',
            ),
          )
          .finally(() => {
            clearTimeout(timer);
            setTelemetryActive(false);
            resolve();
          });
      });
      return stopping;
    },
  };
}

export function flushOnTermination(handle: TelemetryHandle): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void handle.shutdown().finally(() => process.kill(process.pid, signal));
    });
  }
}
