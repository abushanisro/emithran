import fs from 'node:fs';
import path from 'node:path';

import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { proxy } from '@/proxy';

let authResponse: () => NextResponse = () => NextResponse.next();
vi.mock('@/lib/auth0', () => ({
  getAuth0: () => ({ middleware: () => Promise.resolve(authResponse()) }),
}));

const scriptSrc = (csp: string) =>
  csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith('script-src')) ?? '';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  authResponse = () => {
    const res = NextResponse.next();
    res.cookies.set('appSession', 'rolled');
    return res;
  };
});
afterEach(() => vi.unstubAllEnvs());

describe('production CSP', () => {
  it('allows scripts by per-request nonce only, with no unsafe-inline', async () => {
    const res = await proxy(new NextRequest('https://app.example.com/projects'));
    const csp = res.headers.get('content-security-policy') ?? '';
    const script = scriptSrc(csp);
    const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(script)?.[1];
    expect(nonce).toBeDefined();
    expect(nonce?.length ?? 0).toBeGreaterThanOrEqual(22);
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");

    expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(res.headers.get('x-nonce')).toBeNull();
    expect(res.headers.getSetCookie().join(';')).toContain('appSession=rolled');
  });

  it('announces no rate limit of its own: the made-up figures are gone, the real ones come from the API', async () => {
    const res = await proxy(new NextRequest('https://app.example.com/projects'));
    expect(
      [...res.headers.keys()].filter((name) =>
        name.toLowerCase().startsWith('x-ratelimit'),
      ),
    ).toEqual([]);
  });

  const cspOf = async (path = '/projects') =>
    (await proxy(new NextRequest(`https://app.example.com${path}`))).headers.get(
      'content-security-policy',
    ) ?? '';
  const directive = (csp: string, name: string) =>
    csp
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.startsWith(`${name} `)) ?? '';
  const outsideHosts = (csp: string) =>
    [...csp.matchAll(/(?:https?|wss?):\/\/[^\s;]+/g)].map((m) => m[0]);

  it('cannot be shown inside a frame by another site, in production and in development', async () => {
    expect(directive(await cspOf(), 'frame-ancestors')).toBe("frame-ancestors 'self'");
    vi.stubEnv('NODE_ENV', 'development');
    expect(directive(await cspOf(), 'frame-ancestors')).toBe("frame-ancestors 'self'");
  });

  it('names no outside host but the file store: the pages talk to their own server and to nobody else', async () => {
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', 'files.example.com');
    const csp = await cspOf();
    expect(outsideHosts(csp)).toEqual(['https://files.example.com']);
    expect(directive(csp, 'connect-src')).toBe(
      "connect-src 'self' https://files.example.com",
    );
    expect(directive(csp, 'img-src')).toBe("img-src 'self' data: blob: https:");
  });

  it('in development, shows images from a local http file store, as the 3D viewer loads its posters from it', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', '127.0.0.1');
    const csp = await cspOf();
    expect(directive(csp, 'img-src')).toBe(
      "img-src 'self' data: blob: https: http://127.0.0.1:* https://127.0.0.1",
    );
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', '');
    expect(directive(await cspOf(), 'img-src')).toBe("img-src 'self' data: blob: https:");
  });

  it('in development, names a file store entry that has its port on that port', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', '127.0.0.1:8333');
    const csp = await cspOf();
    expect(directive(csp, 'img-src')).toBe(
      "img-src 'self' data: blob: https: http://127.0.0.1:8333 https://127.0.0.1:8333",
    );
    expect(directive(csp, 'connect-src')).toContain(
      'http://127.0.0.1:8333 https://127.0.0.1:8333',
    );
  });

  it('names no outside host at all where the file store has no host of its own', async () => {
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', '');
    const csp = await cspOf();
    expect(outsideHosts(csp)).toEqual([]);
    expect(directive(csp, 'connect-src')).toBe("connect-src 'self'");
  });

  it('loads no outside script, whatever host the app runs on', async () => {
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', '');
    vi.stubEnv('VERCEL', '1');
    expect(outsideHosts(await cspOf())).toEqual([]);
    expect(scriptSrc(await cspOf())).not.toContain('vercel');
  });

  it('the layout asks the browser to connect to no outside host: the fonts are built into the app', () => {
    const layout = fs.readFileSync(path.resolve(process.cwd(), 'app/layout.tsx'), 'utf8');
    expect(layout).not.toMatch(/rel="(preconnect|dns-prefetch|preload)"/);
    expect(layout).toContain("from 'next/font/google'");
  });

  it('uses a fresh nonce on every request', async () => {
    const nonceOf = async () =>
      /'nonce-([^']+)'/.exec(
        (await proxy(new NextRequest('https://app.example.com/'))).headers.get(
          'content-security-policy',
        ) ?? '',
      )?.[1];
    expect(await nonceOf()).not.toBe(await nonceOf());
  });

  it('returns a redirect from Auth0 unchanged apart from the security headers', async () => {
    authResponse = () => NextResponse.redirect('https://app.example.com/auth/login');
    const res = await proxy(new NextRequest('https://app.example.com/projects'));
    expect(res.status).toBe(307);
    expect(res.headers.get('x-middleware-request-x-nonce')).toBeNull();
  });
});
