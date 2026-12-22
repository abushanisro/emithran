import Anthropic from '@anthropic-ai/sdk';
import { HttpStatus, type HttpException } from '@nestjs/common';

import {
  aiProviderError,
  aiServiceRefusal,
  refusedByAiService,
} from './ai-service-errors';
import { TryAgainLaterException } from '../http/try-again-later.exception';

const body = (message: string, type = 'invalid_request_error') => ({
  type: 'error',
  error: { type, message },
});
const answer = (error: HttpException | null) =>
  error?.getResponse() as { code?: string; message?: string } | undefined;

describe('aiServiceRefusal', () => {
  it("says a workspace at its usage limit is the AI service's limit, with the day it ends, not a bug of ours", () => {
    const raw = new Anthropic.BadRequestError(
      400,
      body(
        'You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.',
      ),
      undefined,
      new Headers(),
    );
    const refusal = aiServiceRefusal(raw);
    expect(refusal?.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(answer(refusal)?.code).toBe('AI_ACCOUNT_LIMIT');
    expect(answer(refusal)?.message).toContain(
      'it allows calls again on 2027-01-01 at 00:00 UTC',
    );
    expect(answer(refusal)?.message).toContain('Anthropic Console');
    expect(aiProviderError(refusal)).toBe(raw);
    expect(refusedByAiService(refusal)).toBe(true);
  });

  it('says an account out of credit is the account', () => {
    const raw = new Anthropic.BadRequestError(
      400,
      body('Your credit balance is too low to access the Anthropic API.'),
      undefined,
      new Headers(),
    );
    expect(answer(aiServiceRefusal(raw))?.code).toBe('AI_ACCOUNT_LIMIT');
  });

  it('asks to try again later when the service is busy or down, and keeps the SDK error for the streams that read it', () => {
    const limited = new Anthropic.RateLimitError(
      429,
      body('Rate limited', 'rate_limit_error'),
      undefined,
      new Headers(),
    );
    const refusal = aiServiceRefusal(limited);
    expect(refusal).toBeInstanceOf(TryAgainLaterException);
    expect(aiProviderError(refusal)).toBeInstanceOf(Anthropic.RateLimitError);
    expect(
      aiServiceRefusal(
        new Anthropic.InternalServerError(
          529,
          body('Overloaded', 'overloaded_error'),
          undefined,
          new Headers(),
        ),
      ),
    ).toBeInstanceOf(TryAgainLaterException);
    expect(
      answer(
        aiServiceRefusal(new Anthropic.APIConnectionError({ message: 'fetch failed' })),
      )?.code,
    ).toBe('AI_SERVICE_UNREACHABLE');
  });

  it("gives back unchanged what is our own: a malformed request, an abort, an error that is not the SDK's", () => {
    expect(
      aiServiceRefusal(
        new Anthropic.BadRequestError(
          400,
          body('messages: field required'),
          undefined,
          new Headers(),
        ),
      ),
    ).toBeNull();
    expect(aiServiceRefusal(new Anthropic.APIUserAbortError())).toBeNull();
    expect(aiServiceRefusal(new Error('boom'))).toBeNull();
    expect(refusedByAiService(new Error('boom'))).toBe(false);
  });
});
