import { test, expect, request as pwRequest } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const SAME_ORIGIN = { origin: BASE };

const AI_ROUTES = ['/api/vave/drawing-analysis'];

test.describe('anonymous caller', () => {
  for (const route of AI_ROUTES) {
    test(`POST ${route} is refused`, async () => {
      const anon = await pwRequest.newContext({
        baseURL: BASE,
        extraHTTPHeaders: SAME_ORIGIN,
        storageState: { cookies: [], origins: [] },
      });
      const res = await anon.post(route, { data: { prompt: 'x', bomItemId: 'x' } });
      expect(res.status()).toBe(401);
      await anon.dispose();
    });
  }

  test('GET /api/file-proxy is refused', async () => {
    const anon = await pwRequest.newContext({
      baseURL: BASE,
      extraHTTPHeaders: SAME_ORIGIN,
      storageState: { cookies: [], origins: [] },
    });
    const res = await anon.get('/api/file-proxy?url=https://example.com/x.pdf');
    expect(res.status()).toBe(401);
    await anon.dispose();
  });
});

test.describe('signed-in caller', () => {
  test.use({ extraHTTPHeaders: SAME_ORIGIN });
  test.skip(
    process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === 'true',
    'needs a real sign-in; the bypass does not cover server routes that spend money',
  );
  const UNTRUSTED = [
    'http://169.254.169.254/latest/meta-data',
    'http://127.0.0.1:4000/health',
    'https://evil.example.com/x.pdf',
  ];

  for (const url of UNTRUSTED) {
    test(`file-proxy will not fetch ${url}`, async ({ request }) => {
      const res = await request.get(`/api/file-proxy?url=${encodeURIComponent(url)}`);
      expect(res.status()).toBe(400);
    });
  }
});
