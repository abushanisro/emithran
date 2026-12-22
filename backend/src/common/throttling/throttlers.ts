import { createHash } from 'node:crypto';
import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { ThrottlerModuleOptions } from '@nestjs/throttler';

export const AI_THROTTLER = 'ai';
export const DEFAULT_AI_LIMIT_PER_MINUTE = 20;

const SPENDS_AI = 'emithran:spends-ai';

export const SpendsAi = (): MethodDecorator & ClassDecorator =>
  SetMetadata(SPENDS_AI, true);

function spendsAi(context: ExecutionContext): boolean {
  return (
    Reflect.getMetadata(SPENDS_AI, context.getHandler()) === true ||
    Reflect.getMetadata(SPENDS_AI, context.getClass()) === true
  );
}

type Setting = (name: string, fallback: number) => number;

export const DEFAULT_ORG_LIMIT = 3_000;
export const DEFAULT_ORG_TTL_MS = 60_000;

export function orgThrottleOptions(setting: Setting): { limit: number; ttl: number } {
  return {
    limit: setting('ORG_THROTTLE_LIMIT', DEFAULT_ORG_LIMIT),
    ttl: setting('ORG_THROTTLE_TTL', DEFAULT_ORG_TTL_MS),
  };
}

export function throttlerOptions(setting: Setting): ThrottlerModuleOptions {
  return {
    throttlers: [
      { ttl: setting('THROTTLE_TTL', 60_000), limit: setting('THROTTLE_LIMIT', 100) },
      {
        name: AI_THROTTLER,
        ttl: 60_000,
        limit: setting('AI_LIMIT_PER_MINUTE', DEFAULT_AI_LIMIT_PER_MINUTE),
        skipIf: (context) => !spendsAi(context),
        generateKey: (_context, tracker, name) =>
          createHash('sha256').update(`${name}-${tracker}`).digest('hex'),
      },
    ],
  };
}
