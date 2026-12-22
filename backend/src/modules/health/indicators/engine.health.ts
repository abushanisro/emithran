import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  HealthCheckError,
  HealthIndicator,
  type HealthIndicatorResult,
} from '@nestjs/terminus';

const PROBE_TIMEOUT_MS = 2_000;

@Injectable()
export class EngineHealthIndicator extends HealthIndicator {
  constructor(private readonly config: ConfigService) {
    super();
  }

  async check(
    key: string,
    urlVariable: 'CAD_ENGINE_URL',
    path: string,
  ): Promise<HealthIndicatorResult> {
    const base = this.config.get<string>(urlVariable, '').trim();
    if (!base) return this.getStatus(key, true, { configured: false });

    let reason: string;
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}${path}`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (response.ok) return this.getStatus(key, true, { configured: true });
      reason = `http_${response.status}`;
    } catch (error) {
      reason =
        (error as { name?: string } | null)?.name === 'TimeoutError'
          ? 'timeout'
          : 'unreachable';
    }
    throw new HealthCheckError(
      `${key} is not ready`,
      this.getStatus(key, false, { configured: true, reason }),
    );
  }
}
