export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: number;
  traceState?: string;
  requestId: string;
}

export interface Span {
  spanId: string;
  parentSpanId?: string;
  traceId: string;
  name: string;
  startTime: number;
  endTime?: number;
  duration?: number;
  attributes: Record<string, any>;
  status: 'pending' | 'success' | 'error';
  statusMessage?: string;
}

export function generateTraceId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return (
    Math.random().toString(16).substring(2) +
    Math.random().toString(16).substring(2) +
    Math.random().toString(16).substring(2) +
    Math.random().toString(16).substring(2)
  );
}

export function generateSpanId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '').substring(0, 16);
  }
  return (
    Math.random().toString(16).substring(2) + Math.random().toString(16).substring(2)
  );
}

export function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    var r = (Math.random() * 16) | 0,
      v = c == 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface RequestTrace {
  traceId: string;
  requestId: string;
}

export function createRequestTrace(): RequestTrace {
  return { traceId: generateTraceId(), requestId: generateRequestId() };
}

export function requestTraceHeaders(
  trace: RequestTrace,
  spanId: string,
): Record<string, string> {
  return {
    traceparent: `00-${trace.traceId}-${spanId}-00`,
    'x-request-id': trace.requestId,
  };
}

export function parseTraceparent(traceparent: string): TraceContext | null {
  const parts = traceparent.split('-');
  if (parts.length !== 4) return null;

  const [version, traceId, parentId, flags] = parts;

  if (!version || !traceId || !parentId || !flags) return null;

  if (version !== '00') return null;

  if (!/^[0-9a-f]{32}$/.test(traceId) || traceId === '0'.repeat(32)) {
    return null;
  }

  if (!/^[0-9a-f]{16}$/.test(parentId) || parentId === '0'.repeat(16)) {
    return null;
  }

  if (!/^[0-9a-f]{2}$/.test(flags)) return null;

  return {
    traceId,
    spanId: generateSpanId(),
    parentSpanId: parentId,
    traceFlags: parseInt(flags, 16),
    requestId: generateRequestId(),
  };
}

export function formatTraceparent(context: TraceContext): string {
  const flags = context.traceFlags.toString(16).padStart(2, '0');
  return `00-${context.traceId}-${context.spanId}-${flags}`;
}

export const MAX_RETAINED_SPANS = 200;

export class TraceManager {
  private currentContext: TraceContext | null = null;
  private spans = new Map<string, Span>();
  private spanListeners: Array<(span: Span) => void> = [];

  getOrCreateContext(incoming?: TraceContext): TraceContext {
    if (incoming) {
      this.currentContext = {
        ...incoming,
        spanId: generateSpanId(),
        parentSpanId: incoming.spanId,
        requestId: incoming.requestId || generateRequestId(),
      };
      return this.currentContext;
    }

    if (this.currentContext) {
      return this.currentContext;
    }

    this.currentContext = {
      traceId: generateTraceId(),
      spanId: generateSpanId(),
      traceFlags: 0x01,
      requestId: generateRequestId(),
    };

    return this.currentContext;
  }

  getCurrentContext(): TraceContext | null {
    return this.currentContext;
  }

  startSpan(name: string, attributes: Record<string, any> = {}, traceId?: string): Span {
    const context = this.getOrCreateContext();

    const span: Span = {
      spanId: generateSpanId(),
      parentSpanId: context.spanId,
      traceId: traceId ?? context.traceId,
      name,
      startTime: Date.now(),
      attributes,
      status: 'pending',
    };

    this.spans.set(span.spanId, span);
    while (this.spans.size > MAX_RETAINED_SPANS) {
      const oldest = this.spans.keys().next();
      if (oldest.done) break;
      this.spans.delete(oldest.value);
    }
    return span;
  }

  endSpan(
    spanId: string,
    status: 'success' | 'error' = 'success',
    statusMessage?: string,
  ): void {
    const span = this.spans.get(spanId);
    if (!span) return;

    span.endTime = Date.now();
    span.duration = span.endTime - span.startTime;
    span.status = status;
    if (statusMessage !== undefined) {
      span.statusMessage = statusMessage;
    }

    this.notifyListeners(span);
  }

  addSpanAttributes(spanId: string, attributes: Record<string, any>): void {
    const span = this.spans.get(spanId);
    if (!span) return;

    span.attributes = { ...span.attributes, ...attributes };
  }

  getSpans(): Span[] {
    return Array.from(this.spans.values());
  }

  getSpansForTrace(traceId: string): Span[] {
    return Array.from(this.spans.values()).filter((span) => span.traceId === traceId);
  }

  clearSpans(): void {
    this.spans.clear();
  }

  resetContext(): void {
    this.currentContext = null;
  }

  addSpanListener(listener: (span: Span) => void): () => void {
    this.spanListeners.push(listener);
    return () => {
      const index = this.spanListeners.indexOf(listener);
      if (index > -1) {
        this.spanListeners.splice(index, 1);
      }
    };
  }

  private notifyListeners(span: Span): void {
    this.spanListeners.forEach((listener) => {
      try {
        listener(span);
      } catch (error) {
        // Error in span listener - silently ignored
      }
    });
  }

  exportSpans(spansToExport?: Span[]): {
    traceId: string;
    spans: Array<{
      spanId: string;
      parentSpanId?: string | undefined;
      name: string;
      timestamp: number;
      duration: number;
      tags: Record<string, any>;
      status: string;
    }>;
  }[] {
    const traceMap = new Map<string, Span[]>();
    const sourceSpans = spansToExport || Array.from(this.spans.values());

    sourceSpans.forEach((span) => {
      const spans = traceMap.get(span.traceId) || [];
      spans.push(span);
      traceMap.set(span.traceId, spans);
    });

    return Array.from(traceMap.entries()).map(([traceId, spans]) => ({
      traceId,
      spans: spans.map((span) => ({
        spanId: span.spanId,
        parentSpanId: span.parentSpanId,
        name: span.name,
        timestamp: span.startTime * 1000,
        duration: (span.duration || 0) * 1000,
        tags: span.attributes,
        status: span.status,
      })),
    }));
  }
}

export const traceManager = new TraceManager();

export async function traced<T>(
  name: string,
  fn: (span: Span) => Promise<T>,
  attributes?: Record<string, any>,
): Promise<T> {
  const span = traceManager.startSpan(name, attributes);

  try {
    const result = await fn(span);
    traceManager.endSpan(span.spanId, 'success');
    return result;
  } catch (error) {
    traceManager.endSpan(
      span.spanId,
      'error',
      error instanceof Error ? error.message : String(error),
    );
    throw error;
  }
}

export function getTraceHeaders(context?: TraceContext): Record<string, string> {
  const ctx = context || traceManager.getCurrentContext();
  if (!ctx) return {};

  const headers: Record<string, string> = {
    traceparent: formatTraceparent(ctx),
    'x-request-id': ctx.requestId,
  };

  if (ctx.traceState) {
    headers.tracestate = ctx.traceState;
  }

  return headers;
}
