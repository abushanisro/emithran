export const SESSION_IDLE_POLICY = {
  idleTimeoutMs: 30 * 60_000,
  warningMs: 2 * 60_000,
  jobExtensionMaxMs: 15 * 60_000,
  jobGraceMs: 2 * 60_000,
} as const;

export function idleTimeoutEnabled(): boolean {
  return process.env.SESSION_IDLE_TIMEOUT_ENABLED !== 'false';
}

export type SessionIdlePolicy = { [K in keyof typeof SESSION_IDLE_POLICY]: number };

export interface SessionActivityTimes {
  lastActivityAt: number;
  lastJobAt: number | null;
}

export function sessionDeadline(
  { lastActivityAt, lastJobAt }: SessionActivityTimes,
  policy: SessionIdlePolicy = SESSION_IDLE_POLICY,
): number {
  const idleDeadline = lastActivityAt + policy.idleTimeoutMs;
  if (lastJobAt === null) return idleDeadline;
  const jobDeadline = Math.min(
    lastJobAt + policy.jobGraceMs,
    idleDeadline + policy.jobExtensionMaxMs,
  );
  return Math.max(idleDeadline, jobDeadline);
}
