import { Inject, Injectable } from '@nestjs/common';
import { HealthIndicatorService, type HealthIndicatorResult } from '@nestjs/terminus';

import { OBJECT_STORE, type ObjectStore } from '../../../common/storage/object-store';

const PROBE_TIMEOUT_MS = 2_000;
const REMEMBER_UP_MS = 60_000;

type StoreError = { name?: string; $metadata?: { httpStatusCode?: number } } | null;

function reasonOf(error: unknown): string {
  const e = error as StoreError;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout';
  const status = e?.$metadata?.httpStatusCode;
  if (status === 401 || status === 403) return 'denied';
  if (status === 404) return 'no_bucket';
  return status ? `http_${status}` : 'unreachable';
}

@Injectable()
export class FileStoreHealthIndicator {
  private answeredAt: number | null = null;

  constructor(
    private readonly health: HealthIndicatorService,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  async check<const Key extends string>(key: Key): Promise<HealthIndicatorResult<Key>> {
    const indicator = this.health.check(key);
    if (this.answeredAt !== null && Date.now() - this.answeredAt < REMEMBER_UP_MS)
      return indicator.up();
    try {
      await this.store.ping(AbortSignal.timeout(PROBE_TIMEOUT_MS));
      this.answeredAt = Date.now();
      return indicator.up();
    } catch (error) {
      this.answeredAt = null;
      return indicator.down({ reason: reasonOf(error) });
    }
  }
}
