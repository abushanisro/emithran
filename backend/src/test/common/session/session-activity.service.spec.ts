import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import {
  SESSION_IDLE_POLICY,
  sessionDeadline,
} from '../../../common/session/session-idle-policy';
import {
  SessionActivityService,
  SESSION_CACHE_TTL_MS,
  SESSION_ENDED_CODE,
  SESSION_IDLE_TIMEOUT_CODE,
} from '../../../common/session/session-activity.service';
import { type DatabaseService } from '../../../common/database/database.service';

const MIN = 60_000;
const T0 = Date.parse('2026-10-15T09:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

type Row = {
  last_activity_at: string;
  last_job_at: string | null;
  ended_at?: string | null;
};

function fakeDatabase(opts: { readError?: object; writeError?: object } = {}) {
  const rows = new Map<string, Row>();
  const reads = jest.fn();
  const client = {
    from: () => {
      let id = '';
      let upsert: Record<string, string> | null = null;
      const q: any = {
        select: () => q,
        eq: (_col: string, value: string) => ((id = value), q),
        maybeSingle: async () => {
          reads(id);
          return opts.readError
            ? { data: null, error: opts.readError }
            : { data: rows.get(id) ?? null, error: null };
        },
        upsert: (payload: Record<string, string>) => ((upsert = payload), q),
        single: async () => {
          if (opts.writeError) return { data: null, error: opts.writeError };
          const { session_id, user_id: _user, ...columns } = upsert!;
          const next = {
            ...(rows.get(session_id) ?? { last_activity_at: iso(T0), last_job_at: null }),
            ...columns,
          };
          rows.set(session_id, next);
          return { data: next, error: null };
        },
      };
      return q;
    },
  };
  const service = {
    getPrivilegedClient: jest.fn().mockReturnValue(client),
  } as unknown as DatabaseService;
  return { service, rows, reads };
}

describe('session idle policy', () => {
  it('is the CTO-approved 30-minute timeout with a 2-minute warning and a 15-minute job cap', () => {
    expect(SESSION_IDLE_POLICY).toEqual({
      idleTimeoutMs: 30 * MIN,
      warningMs: 2 * MIN,
      jobExtensionMaxMs: 15 * MIN,
      jobGraceMs: 2 * MIN,
    });
  });

  it('expires 30 minutes after the last user activity when no job is running', () => {
    expect(sessionDeadline({ lastActivityAt: T0, lastJobAt: null })).toBe(T0 + 30 * MIN);
  });

  it('keeps a session alive 2 minutes past each job heartbeat after the idle deadline', () => {
    expect(sessionDeadline({ lastActivityAt: T0, lastJobAt: T0 + 35 * MIN })).toBe(
      T0 + 37 * MIN,
    );
  });

  it('never extends a session more than 15 minutes past the idle deadline, however long the job runs', () => {
    expect(sessionDeadline({ lastActivityAt: T0, lastJobAt: T0 + 44 * MIN })).toBe(
      T0 + 45 * MIN,
    );
    expect(sessionDeadline({ lastActivityAt: T0, lastJobAt: T0 + 90 * MIN })).toBe(
      T0 + 45 * MIN,
    );
  });

  it('ignores an old job heartbeat that ended before the idle deadline', () => {
    expect(sessionDeadline({ lastActivityAt: T0, lastJobAt: T0 + 5 * MIN })).toBe(
      T0 + 30 * MIN,
    );
  });
});

describe('SessionActivityService', () => {
  const originalEnv = process.env.NODE_ENV;
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
  });
  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it('starts the idle clock on the first request of a session', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await expect(svc.assertActive('s1', 'u1', T0)).resolves.toEqual({
      lastActivityAt: T0,
      lastJobAt: null,
    });
    expect(db.rows.get('s1')?.last_activity_at).toBe(iso(T0));
  });

  it('allows requests until the deadline without moving it (API traffic is not activity)', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await svc.assertActive('s1', 'u1', T0 + 29 * MIN);
    expect(db.rows.get('s1')?.last_activity_at).toBe(iso(T0));
  });

  it('rejects a session idle for 30 minutes', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    const err = await svc.assertActive('s1', 'u1', T0 + 30 * MIN).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.getResponse()).toMatchObject({ code: SESSION_IDLE_TIMEOUT_CODE });
  });

  it('serves a still-valid cached deadline without a database read', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    db.reads.mockClear();
    await svc.assertActive('s1', 'u1', T0 + SESSION_CACHE_TTL_MS / 2);
    expect(db.reads).not.toHaveBeenCalled();
  });

  it('re-reads the database before rejecting, so activity recorded by another instance counts', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    db.rows.set('s1', { last_activity_at: iso(T0 + 20 * MIN), last_job_at: null });
    await expect(svc.assertActive('s1', 'u1', T0 + 31 * MIN)).resolves.toMatchObject({
      lastActivityAt: T0 + 20 * MIN,
    });
  });

  it('refuses a session after it was ended at logout, and keeps refusing it', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await svc.end('s1', 'u1', T0 + MIN);
    expect(db.rows.get('s1')?.ended_at).toBe(iso(T0 + MIN));
    const err = await svc.assertActive('s1', 'u1', T0 + 2 * MIN).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.getResponse()).toMatchObject({ code: SESSION_ENDED_CODE });
    await expect(svc.recordActivity('s1', 'u1', 'user', T0 + 3 * MIN)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(svc.assertActive('s1', 'u1', T0 + 4 * MIN)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('can end a session it has never seen (logout right after sign-in)', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.end('s2', 'u1', T0);
    await expect(svc.assertActive('s2', 'u1', T0 + MIN)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('moves the idle clock only on a user heartbeat', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await svc.recordActivity('s1', 'u1', 'user', T0 + 25 * MIN);
    await expect(svc.assertActive('s1', 'u1', T0 + 50 * MIN)).resolves.toBeDefined();
    await expect(svc.assertActive('s1', 'u1', T0 + 55 * MIN)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('lets a running job extend the session, but never past 15 minutes beyond the idle deadline', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    for (let m = 29; m <= 50; m++) {
      if (T0 + m * MIN < T0 + 45 * MIN) {
        await svc.assertActive('s1', 'u1', T0 + m * MIN);
        await svc.recordActivity('s1', 'u1', 'job', T0 + m * MIN);
      }
    }
    await expect(svc.assertActive('s1', 'u1', T0 + 45 * MIN - 1)).resolves.toBeDefined();
    await expect(svc.assertActive('s1', 'u1', T0 + 45 * MIN)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('ends the session 2 minutes after the job finishes, once past the idle deadline', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await svc.recordActivity('s1', 'u1', 'job', T0 + 33 * MIN - 1);
    await expect(svc.assertActive('s1', 'u1', T0 + 34 * MIN)).resolves.toBeDefined();
    await expect(svc.assertActive('s1', 'u1', T0 + 35 * MIN)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('fails closed with 503 (not 401) in production when the check cannot be made', async () => {
    const db = fakeDatabase({
      readError: { code: 'PGRST205', message: 'missing table' },
    });
    const svc = new SessionActivityService(db.service);
    await expect(svc.assertActive('s1', 'u1', T0)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('lets requests through outside production while migration 901 is not applied', async () => {
    process.env.NODE_ENV = 'development';
    const db = fakeDatabase({
      readError: { code: 'PGRST205', message: 'missing table' },
    });
    const svc = new SessionActivityService(db.service);
    await expect(svc.assertActive('s1', 'u1', T0)).resolves.toEqual({
      lastActivityAt: T0,
      lastJobAt: null,
    });
  });

  it.each([['staging'], [''], [undefined]])(
    'fails closed on a missing table when NODE_ENV is %p (not explicitly development or test)',
    async (env) => {
      if (env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = env;
      const db = fakeDatabase({
        readError: { code: 'PGRST205', message: 'missing table' },
      });
      const svc = new SessionActivityService(db.service);
      await expect(svc.assertActive('s1', 'u1', T0)).rejects.toThrow(
        ServiceUnavailableException,
      );
    },
  );

  it('lets requests through in test while migration 901 is not applied', async () => {
    process.env.NODE_ENV = 'test';
    const db = fakeDatabase({ readError: { code: '42P01', message: 'missing table' } });
    const svc = new SessionActivityService(db.service);
    await expect(svc.assertActive('s1', 'u1', T0)).resolves.toEqual({
      lastActivityAt: T0,
      lastJobAt: null,
    });
  });

  it('still fails closed outside production for any other storage error', async () => {
    process.env.NODE_ENV = 'development';
    const db = fakeDatabase({
      readError: { code: '08006', message: 'connection failure' },
    });
    const svc = new SessionActivityService(db.service);
    await expect(svc.assertActive('s1', 'u1', T0)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});

describe('SessionActivityService with the inactivity timeout switched off', () => {
  const previous = process.env.SESSION_IDLE_TIMEOUT_ENABLED;
  beforeEach(() => {
    process.env.SESSION_IDLE_TIMEOUT_ENABLED = 'false';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.SESSION_IDLE_TIMEOUT_ENABLED;
    else process.env.SESSION_IDLE_TIMEOUT_ENABLED = previous;
  });

  it('never ends a session for being idle, however long, and reads it again only after the cache lifetime', async () => {
    const db = fakeDatabase();
    db.rows.set('s1', { last_activity_at: iso(T0 - 24 * 60 * MIN), last_job_at: null });
    const svc = new SessionActivityService(db.service);
    await expect(svc.assertActive('s1', 'u1', T0)).resolves.toBeDefined();
    await expect(svc.assertActive('s1', 'u1', T0 + 300 * MIN)).resolves.toBeDefined();
    expect(db.reads).toHaveBeenCalledTimes(2);
  });

  it('serves a cached session inside the cache lifetime without a read', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await svc.assertActive('s1', 'u1', T0 + SESSION_CACHE_TTL_MS - 1);
    expect(db.reads).toHaveBeenCalledTimes(1);
  });

  it('refuses a session ended on another instance once the cache lifetime has passed', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await new SessionActivityService(db.service).end('s1', 'u1', T0 + 1000);
    await expect(
      svc.assertActive('s1', 'u1', T0 + SESSION_CACHE_TTL_MS + 1),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('still refuses a session after it was ended at logout', async () => {
    const db = fakeDatabase();
    const svc = new SessionActivityService(db.service);
    await svc.assertActive('s1', 'u1', T0);
    await svc.end('s1', 'u1', T0 + MIN);
    await expect(svc.assertActive('s1', 'u1', T0 + 2 * MIN)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      new SessionActivityService(db.service).assertActive('s1', 'u1', T0 + 2 * MIN),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('does not hide a failing session store: with the timeout on it is still a 503 (the switch is read per call)', async () => {
    process.env.SESSION_IDLE_TIMEOUT_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const svc = new SessionActivityService(
      fakeDatabase({ readError: { code: '08006', message: 'down' } }).service,
    );
    await expect(svc.assertActive('s1', 'u1', T0)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});

describe('SessionActivityService.restart: a new sign-in on an Auth0 session left idle (Auth0 keeps the session id)', () => {
  it('the person who signs in again after the idle timeout gets a fresh clock: the first request passes, not a sign-out', async () => {
    const { service: db } = fakeDatabase();
    const svc = new SessionActivityService(db);
    await svc.assertActive('s1', 'u1', T0);
    const back = T0 + 3 * 60 * MIN;
    await expect(svc.assertActive('s1', 'u1', back)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await svc.restart('s1', 'u1', back - 10_000, back - 5_000);
    await expect(svc.assertActive('s1', 'u1', back)).resolves.toMatchObject({
      lastActivityAt: back - 5_000,
    });
  });

  it('clears a logout mark on the same Auth0 session for a real new sign-in', async () => {
    const { service: db } = fakeDatabase();
    const svc = new SessionActivityService(db);
    await svc.assertActive('s1', 'u1', T0);
    await svc.end('s1', 'u1', T0 + MIN);
    await svc.restart('s1', 'u1', T0 + 2 * MIN, T0 + 2 * MIN);
    await expect(svc.assertActive('s1', 'u1', T0 + 3 * MIN)).resolves.toBeDefined();
  });

  it('never revives a session with an authentication from before its last activity (a renewed old token)', async () => {
    const { service: db } = fakeDatabase();
    const svc = new SessionActivityService(db);
    await svc.assertActive('s1', 'u1', T0);
    await svc.recordActivity('s1', 'u1', 'user', T0 + 5 * MIN);
    await expect(svc.restart('s1', 'u1', T0 + MIN, T0 + 60 * MIN)).rejects.toMatchObject({
      response: { code: SESSION_ENDED_CODE },
    });
    await expect(svc.assertActive('s1', 'u1', T0 + 60 * MIN)).rejects.toMatchObject({
      response: { code: SESSION_IDLE_TIMEOUT_CODE },
    });
  });
});
