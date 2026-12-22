import type { Context } from '@opentelemetry/api';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';

type Span = Parameters<SpanProcessor['onStart']>[0];

const ALLOWED_ATTRIBUTES = new Set([
  'http.request.method',
  'http.method',
  'http.route',
  'http.response.status_code',
  'http.status_code',
  'url.scheme',
  'http.scheme',
  'server.address',
  'server.port',
  'net.peer.name',
  'net.peer.port',
  'network.protocol.version',
  'http.flavor',
  'error.type',
  'component',
]);
const ALLOWED_PREFIXES = ['emithran.', 'nestjs.'];

const ALLOWED_EVENT_ATTRIBUTES = new Set(['exception.type']);

export function isAllowedSpanAttribute(key: string): boolean {
  return (
    ALLOWED_ATTRIBUTES.has(key) ||
    ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

function prune(
  attributes: Record<string, unknown> | undefined,
  allowed: (key: string) => boolean,
): void {
  if (!attributes) return;
  for (const key of Object.keys(attributes)) {
    if (!allowed(key)) delete attributes[key];
  }
}

export class AllowListSpanProcessor implements SpanProcessor {
  constructor(private readonly next: SpanProcessor) {}

  onStart(span: Span, parentContext: Context): void {
    this.next.onStart(span, parentContext);
  }

  onEnd(span: ReadableSpan): void {
    try {
      prune(span.attributes as Record<string, unknown>, isAllowedSpanAttribute);
      for (const event of span.events) {
        prune(event.attributes as Record<string, unknown> | undefined, (key) =>
          ALLOWED_EVENT_ATTRIBUTES.has(key),
        );
      }
      if (span.status?.message) {
        try {
          (span.status as { message?: string }).message = undefined;
        } catch {
          (span as { status: unknown }).status = { code: span.status.code };
        }
      }
      for (const link of span.links ?? [])
        prune(
          link.attributes as Record<string, unknown> | undefined,
          isAllowedSpanAttribute,
        );
      const queryAt = span.name.indexOf('?');
      if (queryAt >= 0) (span as { name: string }).name = span.name.slice(0, queryAt);
    } catch {
      return;
    }
    this.next.onEnd(span);
  }

  forceFlush(): Promise<void> {
    return this.next.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.next.shutdown();
  }
}
