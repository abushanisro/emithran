export interface SessionIdlePolicy {
  idleTimeoutMs: number;
  warningMs: number;
  jobExtensionMaxMs: number;
  jobGraceMs: number;
}

export const DEFAULT_SESSION_IDLE_POLICY: SessionIdlePolicy = {
  idleTimeoutMs: 30 * 60_000,
  warningMs: 2 * 60_000,
  jobExtensionMaxMs: 15 * 60_000,
  jobGraceMs: 2 * 60_000,
};

export const USER_HEARTBEAT_INTERVAL_MS = 5 * 60_000;

export const JOB_HEARTBEAT_INTERVAL_MS = 60_000;

export const SESSION_IDLE_TIMEOUT_CODE = 'SESSION_IDLE_TIMEOUT';

export const SESSION_IDLE_TIMEOUT_EVENT = 'emithran:session-idle-timeout';

export interface SessionActivityTimes {
  lastActivityAt: number;
  lastJobAt: number | null;
}

export function sessionDeadline(
  { lastActivityAt, lastJobAt }: SessionActivityTimes,
  policy: SessionIdlePolicy,
): number {
  const idleDeadline = lastActivityAt + policy.idleTimeoutMs;
  if (lastJobAt === null) return idleDeadline;
  const jobDeadline = Math.min(
    lastJobAt + policy.jobGraceMs,
    idleDeadline + policy.jobExtensionMaxMs,
  );
  return Math.max(idleDeadline, jobDeadline);
}

export function isValidPolicy(value: unknown): value is SessionIdlePolicy {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return (
    ['idleTimeoutMs', 'warningMs', 'jobExtensionMaxMs', 'jobGraceMs'] as const
  ).every((k) => typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] > 0);
}

export function isSessionIdleBody(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as { code?: unknown; error?: { code?: unknown } };
  return (
    b.code === SESSION_IDLE_TIMEOUT_CODE || b.error?.code === SESSION_IDLE_TIMEOUT_CODE
  );
}
