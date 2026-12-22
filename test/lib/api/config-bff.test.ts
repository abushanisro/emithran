import { afterEach, describe, expect, it, vi } from 'vitest';

const API = 'http://localhost:4000/api/v1';
const PUBLIC_API = 'https://app.example.test/api/v1';
const INTERNAL_API = 'http://backend:4000/api/v1';

async function apiBase({ browser, internal }: { browser: boolean; internal?: string }) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_API_URL', internal ? PUBLIC_API : API);
  vi.stubEnv('API_URL', internal);
  if (browser) vi.stubGlobal('window', {});
  const { apiConfig } = await import('@/lib/api/config');
  return apiConfig.endpoints.api.v1;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('API base URL', () => {
  it('is the same-origin BFF in the browser', async () => {
    expect(await apiBase({ browser: true })).toBe('/api/v1');
  });

  it('is the API itself on the server, which attaches the token', async () => {
    expect(await apiBase({ browser: false })).toBe(API);
  });

  it('is the internal API on the server, not the public URL behind the BFF', async () => {
    expect(await apiBase({ browser: false, internal: INTERNAL_API })).toBe(INTERNAL_API);
  });

  it('stays the same-origin BFF in the browser when an internal API is set', async () => {
    expect(await apiBase({ browser: true, internal: INTERNAL_API })).toBe('/api/v1');
  });
});
