import Anthropic from '@anthropic-ai/sdk';
import { HttpException, HttpStatus } from '@nestjs/common';

import { TryAgainLaterException } from '../http/try-again-later.exception';

export function aiServiceRefusal(error: unknown): HttpException | null {
  const refusal = refusalOf(error);
  if (refusal) refusal.cause = error;
  return refusal;
}

export function aiProviderError(error: unknown): unknown {
  return error instanceof HttpException && error.cause instanceof Anthropic.APIError
    ? error.cause
    : error;
}

export const refusedByAiService = (error: unknown): boolean =>
  refusalOf(aiProviderError(error)) !== null;

function refusalOf(error: unknown): HttpException | null {
  if (
    !(error instanceof Anthropic.APIError) ||
    error instanceof Anthropic.APIUserAbortError
  )
    return null;
  if (error instanceof Anthropic.APIConnectionError) {
    return new HttpException(
      {
        code: 'AI_SERVICE_UNREACHABLE',
        message: 'The AI service could not be reached. Try again in a moment.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  const said = providerMessage(error);
  if (/usage limit/i.test(said)) {
    const back = /regain access on ([^.]+?)\s*(?:\.|$)/i.exec(said)?.[1];
    return new HttpException(
      {
        code: 'AI_ACCOUNT_LIMIT',
        message: `The AI service has stopped this server's calls: the usage limit set for its Anthropic workspace is reached${back ? ` (it allows calls again on ${back})` : ''}. An administrator can raise the limit in the Anthropic Console.`,
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  if (/credit balance/i.test(said) || error.status === 402) {
    return new HttpException(
      {
        code: 'AI_ACCOUNT_LIMIT',
        message:
          "The AI service has stopped this server's calls: its Anthropic account has no credit left. An administrator can add credit in the Anthropic Console.",
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  if (error.status === 401 || error.status === 403) {
    return new HttpException(
      {
        code: 'AI_NOT_AUTHORIZED',
        message:
          "The AI service refused this server's API key. An administrator must check the key.",
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  if (error.status === 429)
    return new TryAgainLaterException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'The AI service is at its rate limit just now. Try again in a minute.',
      60,
    );
  if (typeof error.status === 'number' && error.status >= 500) {
    return new TryAgainLaterException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'The AI service is overloaded or down just now. Try again in a minute.',
      60,
    );
  }
  return null;
}

function providerMessage(error: Error & { error?: unknown }): string {
  const body: unknown = error.error;
  const inner: unknown =
    typeof body === 'object' && body !== null
      ? (body as { error?: unknown }).error
      : undefined;
  const said: unknown =
    typeof inner === 'object' && inner !== null
      ? (inner as { message?: unknown }).message
      : undefined;
  return typeof said === 'string' ? said : error.message;
}
