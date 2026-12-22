import {
  AuthorizationError,
  InvalidStateError,
  OAuth2Error,
} from '@auth0/nextjs-auth0/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SessionIdleController } from '@/lib/auth/session-idle/controller';
import {
  memoryIdleStorage,
  type IdleStorage,
} from '@/lib/auth/session-idle/shared-state';

import type * as Auth0Server from '@auth0/nextjs-auth0/server';
import type { Auth0ClientOptions, SessionData } from '@auth0/nextjs-auth0/types';

const constructed: Auth0ClientOptions[] = [];
vi.mock('@auth0/nextjs-auth0/server', async (importOriginal) => ({
  ...(await importOriginal<typeof Auth0Server>()),
  Auth0Client: vi.fn(function record(options: Auth0ClientOptions) {
    constructed.push(options);
  }),
}));

async function options(): Promise<Auth0ClientOptions> {
  vi.resetModules();
  constructed.length = 0;
  vi.stubEnv('AUTH0_AUDIENCE', 'https://api.example.com');
  (await import('@/lib/auth0')).getAuth0();
  const built = constructed[0];
  if (!built) throw new Error('Auth0Client was not constructed');
  return built;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Auth0 client options', () => {
  it('turns off the /auth/access-token endpoint, so browser JavaScript cannot fetch a token', async () => {
    expect((await options()).enableAccessTokenEndpoint).toBe(false);
  });

  it('does not re-write the session cookie on ordinary requests, so a late response cannot undo a logout', async () => {
    expect((await options()).session?.rolling).toBe(false);
  });

  it('ends every sign-in after 8 hours at most', async () => {
    expect((await options()).session?.absoluteDuration).toBe(8 * 60 * 60);
  });

  it("keeps only the profile fields the app reads, with the sign-in's own id instead of the token's sid", async () => {
    const { beforeSessionSaved } = await options();
    if (!beforeSessionSaved) throw new Error('beforeSessionSaved is not set');
    const session: SessionData = {
      user: {
        sub: 'auth0|1',
        email: 'a@example.com',
        email_verified: true,
        name: 'A',
        nickname: 'a',
        given_name: 'A',
        family_name: 'B',
        picture: 'https://example.com/a.png',
        updated_at: '2026-11-13',
        sid: 'from-the-id-token',
        nonce: 'n',
        at_hash: 'h',
      },
      tokenSet: { accessToken: 'at', expiresAt: 0 },
      internal: { sid: 'sid-1', createdAt: 0 },
    };
    const saved = await beforeSessionSaved(session, null);
    expect(saved.user).toEqual({
      sub: 'auth0|1',
      name: 'A',
      picture: 'https://example.com/a.png',
      sid: 'sid-1.0',
    });
    expect(saved.tokenSet).toBe(session.tokenSet);
  });

  it('leaves out a profile field the ID token did not carry instead of saving it empty', async () => {
    const { beforeSessionSaved } = await options();
    if (!beforeSessionSaved) throw new Error('beforeSessionSaved is not set');
    const saved = await beforeSessionSaved(
      {
        user: { sub: 'auth0|1' },
        tokenSet: { accessToken: 'at', expiresAt: 0 },
        internal: { sid: 's', createdAt: 0 },
      },
      null,
    );
    expect(saved.user).toEqual({ sub: 'auth0|1', sid: 's.0' });
  });
});

describe('the id the idle timer keys on', () => {
  const HOUR = 3600;
  const MONDAY_9AM = Date.parse('2026-11-30T09:00:00Z') / 1000;

  async function signInId(
    createdAt: number,
    auth0Sid = 'kept-by-auth0',
  ): Promise<string> {
    const { beforeSessionSaved } = await options();
    if (!beforeSessionSaved) throw new Error('beforeSessionSaved is not set');
    const saved = await beforeSessionSaved(
      {
        user: { sub: 'auth0|1' },
        tokenSet: { accessToken: 'at', expiresAt: 0 },
        internal: { sid: auth0Sid, createdAt },
      },
      null,
    );
    return saved.user.sid as string;
  }

  function tab(sessionId: string, storage: IdleStorage, nowSeconds: number) {
    const onExpire = vi.fn();
    const controller = new SessionIdleController(sessionId, {
      now: () => nowSeconds * 1000,
      storage,
      status: () => Promise.resolve({ ok: true }),
      beat: () => Promise.resolve({ ok: true }),
      onExpire,
      localJobCount: () => 0,
    });
    return { controller, onExpire };
  }

  it('is new for every sign-in, so what the last visit left in the browser cannot sign the next one out', async () => {
    const browser = memoryIdleStorage();
    const monday = tab(await signInId(MONDAY_9AM), browser, MONDAY_9AM);
    monday.controller.start();
    monday.controller.stop();
    const tuesday = tab(
      await signInId(MONDAY_9AM + 24 * HOUR),
      browser,
      MONDAY_9AM + 24 * HOUR,
    );
    expect(tuesday.controller.start()).toMatchObject({
      phase: 'active',
      remainingMs: 30 * 60_000,
    });
    expect(tuesday.onExpire).not.toHaveBeenCalled();
  });

  it('stays the same through a token refresh, which saves the same sign-in again', async () => {
    expect(await signInId(MONDAY_9AM)).toBe(await signInId(MONDAY_9AM));
  });

  it('still tells two browsers apart', async () => {
    expect(await signInId(MONDAY_9AM, 'chrome')).not.toBe(
      await signInId(MONDAY_9AM, 'safari'),
    );
  });
});

describe('Auth0 sign-in callback', () => {
  async function onCallback() {
    vi.stubEnv('APP_BASE_URL', 'https://app.example.com');
    const hook = (await options()).onCallback;
    if (!hook) throw new Error('onCallback is not set');
    return hook;
  }

  it('sends a reused or expired sign-in link back to the sign-in page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await (await onCallback())(new InvalidStateError(), {}, null);
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/auth?error=invalid_state',
    );
  });

  it("sends an Auth0 refusal back to the sign-in page, logging Auth0's message instead of putting it in the URL", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cause = new OAuth2Error({
      code: 'invalid_request',
      message: 'Client "abc" is not authorized to access resource server',
    });
    const res = await (
      await onCallback()
    )(new AuthorizationError({ cause }), { appBaseUrl: 'https://app.example.com' }, null);
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/auth?error=authorization_error',
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('not authorized to access resource server'),
    );
  });

  it('sends a successful sign-in to the page it started from', async () => {
    const res = await (
      await onCallback()
    )(null, { appBaseUrl: 'https://app.example.com', returnTo: '/projects' }, null);
    expect(res.headers.get('location')).toBe('https://app.example.com/projects');
  });

  it('never leaves the app after sign-in, even for a protocol-relative return path', async () => {
    const res = await (
      await onCallback()
    )(null, { appBaseUrl: 'https://app.example.com', returnTo: '//evil.example' }, null);
    expect(res.headers.get('location')).toBe('https://app.example.com/');
  });
});
