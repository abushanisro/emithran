import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetRateLimits } from '@/lib/server/rate-limit';

const state = vi.hoisted(() => ({ user: null as string | null }));
vi.mock('@/lib/auth0', () => ({
  getAuth0: () => ({
    getAccessToken: () =>
      state.user
        ? Promise.resolve({ token: `token-of-${state.user}` })
        : Promise.reject(new Error('no session')),
  }),
}));
vi.mock('@/lib/server/auth0-caller', () => ({
  resolveAuth0Caller: (token: string) =>
    Promise.resolve({ status: 'ok', userId: token.replace('token-of-', '') }),
}));

const { requireUserForAi, requireUserWithinLimit } = await import('@/lib/server/auth');

const statusOf = async (call: Promise<{ ok: boolean; response?: Response }>) => {
  const result = await call;
  return result.ok ? 200 : (result.response?.status ?? 0);
};

beforeEach(() => {
  resetRateLimits();
  state.user = 'user-a';
});
afterEach(() => vi.useRealTimers());

describe('requireUserWithinLimit', () => {
  it("lets a signed-in person make 100 requests a minute on a route, the backend's own figure, and refuses the next with Retry-After", async () => {
    for (let i = 0; i < 100; i++)
      expect(await statusOf(requireUserWithinLimit('cad'))).toBe(200);
    const refused = await requireUserWithinLimit('cad');
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.response.status).toBe(429);
    expect(Number(refused.response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(Number(refused.response.headers.get('Retry-After'))).toBeLessThanOrEqual(60);
  });

  it('counts each person and each route by itself', async () => {
    for (let i = 0; i < 100; i++) await requireUserWithinLimit('cad');
    expect(await statusOf(requireUserWithinLimit('cad'))).toBe(429);
    expect(await statusOf(requireUserWithinLimit('file-proxy'))).toBe(200);
    state.user = 'user-b';
    expect(await statusOf(requireUserWithinLimit('cad'))).toBe(200);
  });

  it('lets the person in again when the minute is over', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    for (let i = 0; i < 100; i++) await requireUserWithinLimit('cad');
    expect(await statusOf(requireUserWithinLimit('cad'))).toBe(429);
    vi.setSystemTime(1_000_000 + 60_000);
    expect(await statusOf(requireUserWithinLimit('cad'))).toBe(200);
  });

  it('answers 401 without a session, and counts nothing against anyone', async () => {
    state.user = null;
    for (let i = 0; i < 150; i++)
      expect(await statusOf(requireUserWithinLimit('cad'))).toBe(401);
    state.user = 'user-a';
    expect(await statusOf(requireUserWithinLimit('cad'))).toBe(200);
  });

  it('keeps the tighter limit of the paid drawing analysis: 20 a minute', async () => {
    for (let i = 0; i < 20; i++)
      expect(await statusOf(requireUserForAi('vave-drawing-analysis'))).toBe(200);
    expect(await statusOf(requireUserForAi('vave-drawing-analysis'))).toBe(429);
  });
});

describe('every own API route', () => {
  const WITHOUT_OWN_LIMIT: Record<string, string> = {
    health: 'public, answers from a remembered probe',
    'health/ready': 'public, answers from a remembered probe',
    'v1/[...path]':
      'forwards to the backend, which applies its limits per person and per organization',
  };
  const root = path.resolve(process.cwd(), 'app/api');
  const routes = (dir: string): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) =>
        entry.isDirectory()
          ? routes(path.join(dir, entry.name))
          : entry.name === 'route.ts'
            ? [path.relative(root, dir)]
            : [],
      );

  it('holds each caller to a limit', () => {
    const found = routes(root).sort();
    expect(found).toEqual(expect.arrayContaining(Object.keys(WITHOUT_OWN_LIMIT)));
    expect(found.length).toBeGreaterThan(Object.keys(WITHOUT_OWN_LIMIT).length);
    const unlimited = found.filter(
      (route) =>
        !/requireUserWithinLimit\(|requireUserForAi\(/.test(
          fs.readFileSync(path.join(root, route, 'route.ts'), 'utf8'),
        ),
    );
    expect(unlimited).toEqual(Object.keys(WITHOUT_OWN_LIMIT).sort());
  });
});
