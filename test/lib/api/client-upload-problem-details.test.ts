import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api/client';
import { setupInterceptors } from '@/lib/api/interceptors';

describe('the API client with a refused upload', () => {
  beforeEach(() => {
    setupInterceptors(apiClient);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads the detail and code of a problem-details answer', async () => {
    const problem = {
      type: 'about:blank',
      title: 'Too Many Requests',
      status: 429,
      detail: 'Your daily AI allowance is used up.',
      code: 'AI_BUDGET_EXCEEDED',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(problem), {
            status: 429,
            headers: { 'content-type': 'application/problem+json; charset=utf-8' },
          }),
        ),
      ),
    );
    await expect(
      apiClient.uploadFiles('/drawing-readings', new FormData(), { timeout: 5_000 }),
    ).rejects.toMatchObject({
      message: 'Your daily AI allowance is used up.',
      statusCode: 429,
      code: 'AI_BUDGET_EXCEEDED',
    });
  });

  it('says "Upload failed" only when the answer says nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('', { status: 400 }))),
    );
    await expect(
      apiClient.uploadFiles('/drawing-readings', new FormData(), { timeout: 5_000 }),
    ).rejects.toMatchObject({ message: 'Upload failed', statusCode: 400 });
  });
});
