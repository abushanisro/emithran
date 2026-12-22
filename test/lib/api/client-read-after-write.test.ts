import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api/client';
import { setupInterceptors } from '@/lib/api/interceptors';

const addressOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
const json = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('the API client: a read after a write', () => {
  beforeEach(() => {
    setupInterceptors(apiClient);
  });
  afterEach(() => vi.unstubAllGlobals());

  function server() {
    let total = 0;
    let releaseSlowRead: () => void = () => undefined;
    const reads: string[] = [];
    const fetched = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = addressOf(input),
        method = init?.method ?? 'GET';
      if (method === 'POST') {
        total = 279.14;
        return Promise.resolve(json({ message: 'recalculated' }));
      }
      const seen = total;
      reads.push(url);
      if (reads.length === 1)
        return new Promise<Response>((resolve) => {
          releaseSlowRead = () => {
            resolve(json({ totalCost: seen }));
          };
        });
      return Promise.resolve(json({ totalCost: seen }));
    });
    vi.stubGlobal('fetch', fetched);
    return {
      reads,
      release: () => {
        releaseSlowRead();
      },
    };
  }

  it('shares one request between reads that overlap', async () => {
    const { reads, release } = server();
    const first = apiClient.get<{ totalCost: number }>('/boms/b1');
    const second = apiClient.get<{ totalCost: number }>('/boms/b1');
    await vi.waitFor(() => {
      expect(reads).toHaveLength(1);
    });
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([
      { totalCost: 0 },
      { totalCost: 0 },
    ]);
    expect(reads).toHaveLength(1);
  });

  it('asks again after a write, and is not handed the answer of a read that began before it', async () => {
    const { reads, release } = server();
    const before = apiClient.get<{ totalCost: number }>('/boms/b1');
    await vi.waitFor(() => {
      expect(reads).toHaveLength(1);
    });
    await apiClient.post('/boms/b1/cost-recalculations', {});
    const after = await apiClient.get<{ totalCost: number }>('/boms/b1');
    expect(after).toEqual({ totalCost: 279.14 });
    expect(reads).toHaveLength(2);
    release();
    await expect(before).resolves.toEqual({ totalCost: 0 });
  });

  it('ends the sharing after a write that failed too: what the server did with it is not known', async () => {
    let posts = 0;
    const reads: string[] = [];
    let releaseSlowRead: () => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') !== 'GET') {
          posts++;
          return Promise.resolve(
            new Response(JSON.stringify({ title: 'Bad Request', status: 400 }), {
              status: 400,
              headers: { 'content-type': 'application/problem+json' },
            }),
          );
        }
        reads.push(addressOf(input));
        if (reads.length === 1)
          return new Promise<Response>((resolve) => {
            releaseSlowRead = () => {
              resolve(json({ n: 1 }));
            };
          });
        return Promise.resolve(json({ n: 2 }));
      }),
    );
    const before = apiClient.get<{ n: number }>('/boms/b2');
    await vi.waitFor(() => {
      expect(reads).toHaveLength(1);
    });
    await expect(
      apiClient.post('/boms/b2/cost-recalculations', {}, { retry: false }),
    ).rejects.toBeTruthy();
    expect(posts).toBe(1);
    await expect(apiClient.get<{ n: number }>('/boms/b2')).resolves.toEqual({ n: 2 });
    releaseSlowRead();
    await expect(before).resolves.toEqual({ n: 1 });
  });
});
