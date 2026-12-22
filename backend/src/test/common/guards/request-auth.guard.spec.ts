import {
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { type Reflector } from '@nestjs/core';

import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { RequestAuthGuard } from '../../../common/guards/request-auth.guard';
import { type SessionActivityService } from '../../../common/session/session-activity.service';
import { type DatabaseService } from '../../../common/database/database.service';
import {
  type AuthenticatedRequestUser,
  type IdentityService,
} from '../../../modules/auth/identity.service';

const fake = <T>(impl: Partial<T>): T => impl as T;

interface Request {
  headers: Record<string, string | undefined>;
  query?: Record<string, string>;
  user?: unknown;
  accessToken?: string;
  sessionId?: string;
}

const AUTH0_USER: AuthenticatedRequestUser = {
  user: { id: 'user-1', email: 'a@acme.com', role: 'authenticated' },
  dbToken: 'db-token-for-user-1',
  sessionId: 'sid-1',
};

function setup(
  opts: {
    isPublic?: boolean;
    bypass?: boolean;
    adminUserId?: jest.Mock;
    authenticate?: jest.Mock;
    assertActive?: jest.Mock;
  } = {},
) {
  const authenticate = opts.authenticate ?? jest.fn().mockResolvedValue(AUTH0_USER);
  const assertActive =
    opts.assertActive ??
    jest.fn().mockResolvedValue({ lastActivityAt: 0, lastJobAt: null });
  const getAdminUserId = opts.adminUserId ?? jest.fn().mockResolvedValue('admin-1');
  const mintDbUserToken = jest.fn((id: string) => `db-token-for-${id}`);
  const metadata: Record<string, unknown> = { [IS_PUBLIC_KEY]: opts.isPublic ?? false };
  const guard = new RequestAuthGuard(
    fake<Reflector>({
      getAllAndOverride: ((key: string) =>
        metadata[key]) as unknown as Reflector['getAllAndOverride'],
    }),
    fake<DatabaseService>({
      isDevAuthBypassEnabled: () => opts.bypass ?? false,
      getAdminFallbackEmail: () => 'dev@acme.com',
      getAdminUserId,
      mintDbUserToken,
    }),
    fake<SessionActivityService>({ assertActive }),
    fake<IdentityService>({ authenticate }),
  );
  const responseHeaders: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => {
      responseHeaders[name] = value;
    },
  };
  const run = (request: Request) =>
    guard.canActivate(
      fake<ExecutionContext>({
        getHandler: () => () => undefined,
        getClass: <T>() => class {} as T,
        switchToHttp: () =>
          fake<ReturnType<ExecutionContext['switchToHttp']>>({
            getRequest: <T>() => request as T,
            getResponse: (() => response) as ReturnType<
              ExecutionContext['switchToHttp']
            >['getResponse'],
          }),
      }),
    );
  return {
    run,
    authenticate,
    assertActive,
    getAdminUserId,
    mintDbUserToken,
    responseHeaders,
  };
}

describe('RequestAuthGuard (Auth0)', () => {
  it('lets public routes through without a token', async () => {
    const { run, authenticate } = setup({ isPublic: true });
    await expect(run({ headers: {} })).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('authenticates a bearer token through Auth0, checks the idle deadline, and attaches the database token', async () => {
    const { run, authenticate, assertActive } = setup();
    const request: Request = { headers: { authorization: 'Bearer auth0-token' } };

    await expect(run(request)).resolves.toBe(true);

    expect(authenticate).toHaveBeenCalledWith('auth0-token');
    expect(assertActive).toHaveBeenCalledWith('sid-1', 'user-1');
    expect(request).toMatchObject({
      user: AUTH0_USER.user,
      accessToken: 'db-token-for-user-1',
      sessionId: 'sid-1',
    });
  });

  it('rejects an invalid token even with the development bypass on: the bypass never rescues a bad token', async () => {
    const { run, getAdminUserId } = setup({
      bypass: true,
      authenticate: jest.fn().mockRejectedValue(new UnauthorizedException()),
    });
    await expect(
      run({ headers: { authorization: 'Bearer forged' } }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(getAdminUserId).not.toHaveBeenCalled();
  });

  it('rejects an idle session', async () => {
    const { run } = setup({
      assertActive: jest.fn().mockRejectedValue(new UnauthorizedException('idle')),
    });
    await expect(
      run({ headers: { authorization: 'Bearer auth0-token' } }),
    ).rejects.toThrow('idle');
  });

  it('no longer accepts a token in the query string', async () => {
    const { run, authenticate } = setup();
    await expect(
      run({ headers: {}, query: { token: 'auth0-token' } }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('rejects a request without a token when the development bypass is off (always so in production)', async () => {
    const { run, getAdminUserId } = setup({ bypass: false });
    await expect(run({ headers: {} })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(getAdminUserId).not.toHaveBeenCalled();
  });

  it('with the bypass on, acts as the configured account through RLS with a database token for that account', async () => {
    const { run, mintDbUserToken } = setup({ bypass: true });
    const request: Request = { headers: {} };

    await expect(run(request)).resolves.toBe(true);

    expect(request).toMatchObject({
      user: { id: 'admin-1', email: 'dev@acme.com' },
      accessToken: 'db-token-for-admin-1',
    });
    expect(mintDbUserToken).toHaveBeenCalledWith('admin-1', { email: 'dev@acme.com' });
  });

  it('rejects when the bypass account cannot be found, and looks it up again on the next request', async () => {
    const getAdminUserId = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('admin-1');
    const { run } = setup({ bypass: true, adminUserId: getAdminUserId });

    await expect(run({ headers: {} })).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(run({ headers: {} })).resolves.toBe(true);
    expect(getAdminUserId).toHaveBeenCalledTimes(2);
  });
});

describe('RequestAuthGuard: a login that keeps being refused', () => {
  const bearer = (token: string): Request => ({
    headers: { authorization: `Bearer ${token}` },
  });
  const statusOf = async (attempt: Promise<boolean>): Promise<number> =>
    attempt.then(
      () => 200,
      (e: unknown) => (e instanceof HttpException ? e.getStatus() : 0),
    );

  afterEach(() => jest.restoreAllMocks());

  it('is looked at 30 times in a minute, then answered 429 with Retry-After and no further sign-in work', async () => {
    const authenticate = jest
      .fn()
      .mockRejectedValue(
        new ForbiddenException('This account has not been invited to EMITHRAN'),
      );
    const { run, responseHeaders } = setup({ authenticate });
    for (let i = 0; i < 30; i++)
      expect(await statusOf(run(bearer('uninvited')))).toBe(403);
    expect(authenticate).toHaveBeenCalledTimes(30);

    expect(await statusOf(run(bearer('uninvited')))).toBe(429);
    expect(await statusOf(run(bearer('uninvited')))).toBe(429);
    expect(authenticate).toHaveBeenCalledTimes(30);
    expect(Number(responseHeaders['Retry-After'])).toBeGreaterThan(0);
    expect(Number(responseHeaders['Retry-After'])).toBeLessThanOrEqual(60);
  });

  it('counts a bad or expired token (401) the same way', async () => {
    const authenticate = jest
      .fn()
      .mockRejectedValue(new UnauthorizedException('Invalid or expired token'));
    const { run } = setup({ authenticate });
    for (let i = 0; i < 30; i++) expect(await statusOf(run(bearer('expired')))).toBe(401);
    expect(await statusOf(run(bearer('expired')))).toBe(429);
  });

  it('holds back that login only: another person signs in as usual, from the same place or not', async () => {
    const authenticate = jest.fn((token: string) =>
      token === 'uninvited'
        ? Promise.reject(new ForbiddenException())
        : Promise.resolve(AUTH0_USER),
    );
    const { run } = setup({ authenticate });
    for (let i = 0; i < 31; i++) await statusOf(run(bearer('uninvited')));
    expect(await statusOf(run(bearer('uninvited')))).toBe(429);
    expect(await statusOf(run(bearer('a-colleague')))).toBe(200);
  });

  it('is looked at again when the minute is over: a person invited meanwhile gets in', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const authenticate = jest.fn().mockRejectedValue(new ForbiddenException());
    const { run } = setup({ authenticate });
    for (let i = 0; i < 30; i++) await statusOf(run(bearer('newcomer')));
    expect(await statusOf(run(bearer('newcomer')))).toBe(429);
    now += 60_000;
    authenticate.mockResolvedValue(AUTH0_USER);
    expect(await statusOf(run(bearer('newcomer')))).toBe(200);
  });

  it('does not count an outage (503) against anyone, nor a sign-in that succeeds', async () => {
    const outage = jest
      .fn()
      .mockRejectedValue(
        new ServiceUnavailableException('Sign-in is temporarily unavailable'),
      );
    const down = setup({ authenticate: outage });
    for (let i = 0; i < 40; i++)
      expect(await statusOf(down.run(bearer('someone')))).toBe(503);
    expect(outage).toHaveBeenCalledTimes(40);

    const fine = setup();
    for (let i = 0; i < 40; i++)
      expect(await statusOf(fine.run(bearer('member')))).toBe(200);
  });

  it('counts an ended or idle session like any other refusal, so it is answered 429 before the session row is read again', async () => {
    const assertActive = jest
      .fn()
      .mockRejectedValue(new UnauthorizedException('Session timed out'));
    const { run } = setup({ assertActive });
    for (let i = 0; i < 30; i++) expect(await statusOf(run(bearer('idle')))).toBe(401);
    expect(assertActive).toHaveBeenCalledTimes(30);
    expect(await statusOf(run(bearer('idle')))).toBe(429);
    expect(assertActive).toHaveBeenCalledTimes(30);
    assertActive.mockResolvedValue({ lastActivityAt: 0, lastJobAt: null });
    expect(await statusOf(run(bearer('new-sign-in')))).toBe(200);
  });

  it('does not count a session check that fails for an outage (503)', async () => {
    const assertActive = jest
      .fn()
      .mockRejectedValue(new ServiceUnavailableException('down'));
    const { run } = setup({ assertActive });
    for (let i = 0; i < 40; i++) expect(await statusOf(run(bearer('someone')))).toBe(503);
    expect(assertActive).toHaveBeenCalledTimes(40);
  });
});
