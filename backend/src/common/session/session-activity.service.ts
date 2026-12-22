import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { evictOldestIfFull } from '../cache/bounded-map';
import {
  SESSION_IDLE_POLICY,
  idleTimeoutEnabled,
  sessionDeadline,
  type SessionActivityTimes,
} from './session-idle-policy';

export type ActivityKind = 'user' | 'job';

const TABLE = 'user_session_activity';
const MISSING_TABLE_CODES = new Set(['PGRST205', '42P01']);
const LOCAL_ENVS = new Set(['development', 'test']);
const MAX_CACHED_SESSIONS = 10_000;
export const SESSION_CACHE_TTL_MS = 60_000;

export const SESSION_IDLE_TIMEOUT_CODE = 'SESSION_IDLE_TIMEOUT';
export const SESSION_ENDED_CODE = 'SESSION_ENDED';

type StoredTimes = SessionActivityTimes & { ended: boolean };

@Injectable()
export class SessionActivityService {
  private readonly logger = new Logger(SessionActivityService.name);
  private readonly cache = new Map<string, StoredTimes & { checkedAt: number }>();

  constructor(private readonly databaseService: DatabaseService) {}

  async assertActive(
    sessionId: string,
    userId: string,
    now = Date.now(),
  ): Promise<SessionActivityTimes> {
    const idle = idleTimeoutEnabled();
    const cached = this.cache.get(sessionId);
    if (
      cached &&
      !cached.ended &&
      now - cached.checkedAt < SESSION_CACHE_TTL_MS &&
      (!idle || sessionDeadline(cached) > now)
    )
      return times(cached);

    let stored: StoredTimes | null;
    try {
      stored = await this.read(sessionId);
      stored ??= await this.write(sessionId, userId, {
        last_activity_at: new Date(now).toISOString(),
      });
    } catch (error) {
      return this.unenforcedOrThrow(error, now);
    }
    if (stored.ended) throw this.ended(sessionId);
    if (idle && sessionDeadline(stored) <= now) {
      this.cache.delete(sessionId);
      throw new UnauthorizedException({
        message:
          'Your session ended after 30 minutes of inactivity. Please sign in again.',
        code: SESSION_IDLE_TIMEOUT_CODE,
      });
    }
    this.remember(sessionId, stored, now);
    return times(stored);
  }

  async end(sessionId: string, userId: string, now = Date.now()): Promise<void> {
    try {
      this.remember(
        sessionId,
        await this.write(sessionId, userId, { ended_at: new Date(now).toISOString() }),
        now,
      );
    } catch (error) {
      this.unenforcedOrThrow(error, now);
    }
  }

  async restart(
    sessionId: string,
    userId: string,
    authTimeMs: number,
    now = Date.now(),
  ): Promise<SessionActivityTimes> {
    let stored: StoredTimes | null;
    try {
      stored = await this.read(sessionId);
      if (
        stored &&
        authTimeMs <= Math.max(stored.lastActivityAt, stored.lastJobAt ?? 0)
      ) {
        throw new UnauthorizedException({
          message: 'Not a new sign-in: the session was active after it.',
          code: SESSION_ENDED_CODE,
        });
      }
      stored = await this.write(sessionId, userId, {
        last_activity_at: new Date(now).toISOString(),
        last_job_at: null,
        ended_at: null,
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      return this.unenforcedOrThrow(error, now);
    }
    this.cache.delete(sessionId);
    this.remember(sessionId, stored, now);
    return times(stored);
  }

  async recordActivity(
    sessionId: string,
    userId: string,
    kind: ActivityKind,
    now = Date.now(),
  ): Promise<SessionActivityTimes> {
    const at = new Date(now).toISOString();
    let stored: StoredTimes;
    try {
      stored = await this.write(
        sessionId,
        userId,
        kind === 'user' ? { last_activity_at: at } : { last_job_at: at },
      );
    } catch (error) {
      return this.unenforcedOrThrow(error, now);
    }
    if (stored.ended) throw this.ended(sessionId);
    this.remember(sessionId, stored, now);
    return times(stored);
  }

  private ended(sessionId: string): UnauthorizedException {
    this.cache.delete(sessionId);
    return new UnauthorizedException({
      message: 'This session was signed out. Please sign in again.',
      code: SESSION_ENDED_CODE,
    });
  }

  private get db() {
    return this.databaseService.getPrivilegedClient(
      'session-idle: user_session_activity is service-only, no user RLS policies exist',
    );
  }

  private async read(sessionId: string): Promise<StoredTimes | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .select('last_activity_at, last_job_at, ended_at')
      .eq('session_id', sessionId)
      .maybeSingle();
    if (error) throw storageError(error);
    return data ? toTimes(data) : null;
  }

  private async write(
    sessionId: string,
    userId: string,
    columns: Record<string, string | null>,
  ): Promise<StoredTimes> {
    const { data, error } = await this.db
      .from(TABLE)
      .upsert(
        { session_id: sessionId, user_id: userId, ...columns },
        { onConflict: 'session_id' },
      )
      .select('last_activity_at, last_job_at, ended_at')
      .single();
    if (error) throw storageError(error);
    return toTimes(data);
  }

  private remember(sessionId: string, times: StoredTimes, now: number): void {
    evictOldestIfFull(this.cache, MAX_CACHED_SESSIONS);
    this.cache.set(sessionId, { ...times, checkedAt: now });
  }

  private unenforcedOrThrow(error: unknown, now: number): SessionActivityTimes {
    if (!(error instanceof SessionStorageError)) throw error;
    if (
      LOCAL_ENVS.has(process.env.NODE_ENV ?? '') &&
      error.code &&
      MISSING_TABLE_CODES.has(error.code)
    ) {
      this.logger.warn(
        `${TABLE} is missing (run migration 901); inactivity timeout NOT enforced in ${process.env.NODE_ENV}`,
      );
      return { lastActivityAt: now, lastJobAt: null };
    }
    this.logger.error(
      `Session activity check failed: ${error.code ?? ''} ${error.message}`,
    );
    throw new ServiceUnavailableException({
      message: 'Session check is temporarily unavailable. Please try again.',
      code: 'SESSION_CHECK_UNAVAILABLE',
    });
  }
}

class SessionStorageError extends Error {
  constructor(
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

function storageError(error: { code?: string; message: string }): SessionStorageError {
  return new SessionStorageError(error.code, error.message);
}

function toTimes(row: {
  last_activity_at: string;
  last_job_at: string | null;
  ended_at?: string | null;
}): StoredTimes {
  return {
    lastActivityAt: Date.parse(row.last_activity_at),
    lastJobAt: row.last_job_at ? Date.parse(row.last_job_at) : null,
    ended: Boolean(row.ended_at),
  };
}

function times({ lastActivityAt, lastJobAt }: StoredTimes): SessionActivityTimes {
  return { lastActivityAt, lastJobAt };
}

export { SESSION_IDLE_POLICY };
