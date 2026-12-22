export interface IdempotencyOptions {
  enabled?: boolean;
  key?: string;
  ttl?: number;
  skipMethods?: Array<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>;
}

export interface IdempotencyRecord {
  key: string;
  endpoint: string;
  method: string;
  body: string;
  timestamp: number;
  expiresAt: number;
  response?: any;
  status: 'pending' | 'completed' | 'failed';
}

async function hashBody(body: any): Promise<string> {
  const text = JSON.stringify(body);

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (error) {
      // Web Crypto API failed, using fallback
    }
  }

  try {
    const crypto = require('crypto');
    return crypto.createHash('sha256').update(text).digest('hex');
  } catch {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      const char = text.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(16);
  }
}

export class IdempotencyManager {
  private records = new Map<string, IdempotencyRecord>();
  private cleanupTimer: NodeJS.Timeout | null = null;
  private defaultTTL: number = 24 * 60 * 60 * 1000;

  constructor() {
    this.startCleanup();
  }

  generateKey(): string {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return Math.random().toString(36).substring(2) + Date.now().toString(36);
  }

  shouldUseIdempotency(method: string, options?: IdempotencyOptions): boolean {
    if (options?.enabled === false) return false;

    if (options?.skipMethods?.includes(method as any)) return false;

    return ['POST', 'PUT', 'PATCH'].includes(method);
  }

  async getOrCreateKey(
    endpoint: string,
    method: string,
    body: any,
    options?: IdempotencyOptions,
  ): Promise<{ key: string; isDuplicate: boolean; cachedResponse?: any }> {
    const key = options?.key || this.generateKey();
    const bodyHash = await hashBody(body);
    const ttl = options?.ttl || this.defaultTTL;

    const existing = this.records.get(key);

    if (existing) {
      if (
        existing.endpoint === endpoint &&
        existing.method === method &&
        existing.body === bodyHash &&
        Date.now() < existing.expiresAt
      ) {
        if (existing.status === 'completed' && existing.response) {
          return {
            key,
            isDuplicate: true,
            cachedResponse: existing.response,
          };
        }

        if (existing.status === 'pending') {
          return {
            key,
            isDuplicate: true,
          };
        }
      }
    }

    const record: IdempotencyRecord = {
      key,
      endpoint,
      method,
      body: bodyHash,
      timestamp: Date.now(),
      expiresAt: Date.now() + ttl,
      status: 'pending',
    };

    this.records.set(key, record);

    return {
      key,
      isDuplicate: false,
    };
  }

  markCompleted(key: string, response: any): void {
    const record = this.records.get(key);
    if (!record) return;

    record.status = 'completed';
    record.response = response;
  }

  markFailed(key: string): void {
    const record = this.records.get(key);
    if (!record) return;

    record.status = 'failed';
  }

  getRecord(key: string): IdempotencyRecord | undefined {
    return this.records.get(key);
  }

  isKeyValid(key: string): boolean {
    const record = this.records.get(key);
    if (!record) return false;
    return Date.now() < record.expiresAt;
  }

  invalidateKey(key: string): void {
    this.records.delete(key);
  }

  private cleanup(): void {
    const now = Date.now();
    const toDelete: string[] = [];

    this.records.forEach((record, key) => {
      if (now >= record.expiresAt) {
        toDelete.push(key);
      }
    });

    toDelete.forEach((key) => this.records.delete(key));
  }

  private startCleanup(): void {
    this.cleanupTimer = setInterval(
      () => {
        this.cleanup();
      },
      5 * 60 * 1000,
    );
  }

  stopCleanup(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  getStats(): {
    totalRecords: number;
    pendingRecords: number;
    completedRecords: number;
    failedRecords: number;
    expiredRecords: number;
  } {
    const now = Date.now();
    let pending = 0;
    let completed = 0;
    let failed = 0;
    let expired = 0;

    this.records.forEach((record) => {
      if (now >= record.expiresAt) {
        expired++;
      } else {
        switch (record.status) {
          case 'pending':
            pending++;
            break;
          case 'completed':
            completed++;
            break;
          case 'failed':
            failed++;
            break;
        }
      }
    });

    return {
      totalRecords: this.records.size,
      pendingRecords: pending,
      completedRecords: completed,
      failedRecords: failed,
      expiredRecords: expired,
    };
  }

  clear(): void {
    this.records.clear();
  }

  export(): IdempotencyRecord[] {
    return Array.from(this.records.values());
  }

  import(records: IdempotencyRecord[]): void {
    records.forEach((record) => {
      this.records.set(record.key, record);
    });
  }
}

export const idempotencyManager = new IdempotencyManager();

export const IdempotencyBestPractices = {
  userAction(_userId: string, _action: string, _params?: any): string {
    return typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Date.now().toString();
  },

  scheduledJob(_jobName: string, _executionTime: Date): string {
    return typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Date.now().toString();
  },

  webhook(webhookId: string, eventType: string): string {
    return `webhook-${webhookId}-${eventType}`;
  },
};

export interface IdempotencyMiddleware {
  beforeRequest: (
    endpoint: string,
    method: string,
    body: any,
    options?: IdempotencyOptions,
  ) => Promise<{
    headers: Record<string, string>;
    shouldProceed: boolean;
    cachedResponse?: any;
  }>;

  afterRequest: (key: string, response: any) => void;

  onError: (key: string) => void;
}

export function createIdempotencyMiddleware(
  manager: IdempotencyManager = idempotencyManager,
): IdempotencyMiddleware {
  return {
    async beforeRequest(endpoint, method, body, options) {
      if (!manager.shouldUseIdempotency(method, options)) {
        return { headers: {} as Record<string, string>, shouldProceed: true };
      }

      const { key, isDuplicate, cachedResponse } = await manager.getOrCreateKey(
        endpoint,
        method,
        body,
        options,
      );

      if (isDuplicate && cachedResponse) {
        return {
          headers: { 'Idempotency-Key': key } as Record<string, string>,
          shouldProceed: false,
          cachedResponse,
        };
      }

      return {
        headers: { 'Idempotency-Key': key } as Record<string, string>,
        shouldProceed: true,
      };
    },

    afterRequest(key, response) {
      manager.markCompleted(key, response);
    },

    onError(key) {
      manager.markFailed(key);
    },
  };
}
