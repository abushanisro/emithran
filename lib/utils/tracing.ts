import { isProduction } from '../config';

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  flags: string;
  traceState?: string;
}

export interface CorrelationContext {
  correlationId: string;
  requestId: string;
  sessionId?: string;
  userId?: string;
  trace: TraceContext;
}

function generateSecureHex(length: number): string {
  const bytes = new Uint8Array(length / 2);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateUUID(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

function generateRequestId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);

  for (let i = 0; i < 8; i++) {
    result += chars[(bytes[i] ?? 0) % chars.length] ?? '';
  }

  return result;
}

export function createTraceContext(parentSpanId?: string): TraceContext {
  return {
    traceId: generateSecureHex(32),
    spanId: generateSecureHex(16),
    ...(parentSpanId !== undefined ? { parentSpanId } : {}),
    flags: '01',
    traceState: `mithran=${Date.now()}`,
  };
}

export function parseTraceparent(traceparent: string): TraceContext | null {
  const parts = traceparent.split('-');
  if (parts.length !== 4 || parts[0] !== '00') {
    return null;
  }

  const [, traceId, spanId, flags] = parts;

  if (!traceId || !spanId || !flags) {
    return null;
  }

  if (traceId.length !== 32 || spanId.length !== 16 || flags.length !== 2) {
    return null;
  }

  return {
    traceId,
    spanId,
    parentSpanId: spanId,
    flags,
  };
}

export function formatTraceparent(trace: TraceContext): string {
  return `00-${trace.traceId}-${trace.spanId}-${trace.flags}`;
}

export function createChildSpan(parentTrace: TraceContext): TraceContext {
  return {
    ...parentTrace,
    spanId: generateSecureHex(16),
    parentSpanId: parentTrace.spanId,
  };
}

class CorrelationManager {
  private context: CorrelationContext | null = null;

  initialize(options?: {
    traceparent?: string;
    sessionId?: string;
    userId?: string;
  }): CorrelationContext {
    const { traceparent, sessionId, userId } = options || {};

    const trace = traceparent
      ? parseTraceparent(traceparent) || createTraceContext()
      : createTraceContext();

    const resolvedUserId = userId && isProduction ? this.hashUserId(userId) : userId;

    const ctx: CorrelationContext = {
      correlationId: generateUUID(),
      requestId: generateRequestId(),
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(resolvedUserId !== undefined ? { userId: resolvedUserId } : {}),
      trace,
    };

    this.context = ctx;
    return ctx;
  }

  get(): CorrelationContext | null {
    return this.context;
  }

  createChild(): CorrelationContext {
    if (!this.context) {
      throw new Error('No correlation context initialized');
    }

    return {
      ...this.context,
      requestId: generateRequestId(),
      trace: createChildSpan(this.context.trace),
    };
  }

  getHeaders(): Record<string, string> {
    if (!this.context) {
      return {};
    }

    return {
      traceparent: formatTraceparent(this.context.trace),
      'x-correlation-id': this.context.correlationId,
      'x-request-id': this.context.requestId,
      ...(this.context.sessionId && { 'x-session-id': this.context.sessionId }),
      ...(this.context.userId && { 'x-user-id': this.context.userId }),
      ...(this.context.trace.traceState && { tracestate: this.context.trace.traceState }),
    };
  }

  getLogMetadata(): Record<string, any> {
    if (!this.context) {
      return {};
    }

    return {
      correlationId: this.context.correlationId,
      requestId: this.context.requestId,
      traceId: this.context.trace.traceId,
      spanId: this.context.trace.spanId,
      parentSpanId: this.context.trace.parentSpanId,
      sessionId: this.context.sessionId,
      userId: this.context.userId,
    };
  }

  private hashUserId(userId: string): string {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
      const char = userId.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return `user_${Math.abs(hash).toString(16)}`;
  }
}

export const correlationManager = new CorrelationManager();

export function generateCorrelationContext(options?: {
  sessionId?: string;
  userId?: string;
}): CorrelationContext {
  return correlationManager.initialize(options);
}
