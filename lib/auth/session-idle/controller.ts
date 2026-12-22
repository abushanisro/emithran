import {
  DEFAULT_SESSION_IDLE_POLICY,
  JOB_HEARTBEAT_INTERVAL_MS,
  USER_HEARTBEAT_INTERVAL_MS,
  isValidPolicy,
  sessionDeadline,
  type SessionIdlePolicy,
} from './policy';
import { getNumber, setMax, type IdleStorage, type SharedField } from './shared-state';

export type IdlePhase = 'active' | 'warning' | 'expired';

export interface IdleSnapshot {
  phase: IdlePhase;
  remainingMs: number;
  jobRunning: boolean;
}

export type ServerResult =
  | { ok: true; policy?: unknown; enforced?: boolean | undefined }
  | { ok: false; idle: boolean };

export interface IdleControllerDeps {
  now: () => number;
  storage: IdleStorage;
  status: () => Promise<ServerResult>;
  beat: (kind: 'user' | 'job') => Promise<ServerResult>;
  onExpire: () => void | Promise<void>;
  localJobCount: () => number;
}

const SESSION_FIELDS: SharedField[] = [
  'lastActivityAt',
  'lastJobAt',
  'userBeatSentAt',
  'userBeatCovers',
  'jobBeatSentAt',
  'expiredSession',
];

export class SessionIdleController {
  private policy: SessionIdlePolicy = DEFAULT_SESSION_IDLE_POLICY;
  private expired = false;
  private lastActivityWrite = 0;
  private userBeatInFlight = false;
  private jobBeatInFlight = false;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly sessionId: string,
    private readonly deps: IdleControllerDeps,
  ) {}

  start(): IdleSnapshot {
    const { storage, now } = this.deps;
    if (storage.get('sessionId') !== this.sessionId) {
      for (const f of SESSION_FIELDS) storage.remove(f);
      storage.set('sessionId', this.sessionId);
      storage.set('lastActivityAt', String(now()));
    }
    this.unsubscribe = storage.subscribe((field, value) => {
      if (field === 'expiredSession' && value === this.sessionId) void this.expire();
    });
    if (storage.get('expiredSession') === this.sessionId) {
      void this.expire();
      return this.snapshot(now());
    }
    const first = this.tick();
    if (first.phase === 'active') this.recordActivity();
    void this.deps.status().then((r) => {
      this.handle(r);
    });
    return first;
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  recordActivity(): void {
    if (this.expired || !this.owns()) return;
    const now = this.deps.now();
    if (now - this.lastActivityWrite < 1_000) return;
    if (this.snapshot(now).phase !== 'active') return;
    this.lastActivityWrite = now;
    setMax(this.deps.storage, 'lastActivityAt', now);
  }

  staySignedIn(): void {
    if (this.expired || !this.owns()) return;
    const now = this.deps.now();
    if (now >= this.deadline()) {
      void this.expire();
      return;
    }
    this.lastActivityWrite = now;
    setMax(this.deps.storage, 'lastActivityAt', now);
    void this.sendUserBeat(now);
  }

  serverReportedIdle(): void {
    void this.expire();
  }

  signOutNow(): void {
    void this.expire();
  }

  tick(): IdleSnapshot {
    const now = this.deps.now();
    if (this.expired || !this.owns()) return this.snapshot(now);
    if (now >= this.deadline()) {
      void this.expire();
      return this.snapshot(now);
    }
    this.maybeBeat(now);
    return this.snapshot(now);
  }

  private snapshot(now: number): IdleSnapshot {
    if (this.expired) return { phase: 'expired', remainingMs: 0, jobRunning: false };
    if (!this.owns())
      return {
        phase: 'active',
        remainingMs: this.policy.idleTimeoutMs,
        jobRunning: false,
      };
    const remainingMs = Math.max(0, this.deadline() - now);
    const jobBeat = getNumber(this.deps.storage, 'jobBeatSentAt');
    const jobRunning =
      this.deps.localJobCount() > 0 ||
      (jobBeat !== null && now - jobBeat < JOB_HEARTBEAT_INTERVAL_MS + 30_000);
    const phase: IdlePhase =
      remainingMs <= 0
        ? 'expired'
        : remainingMs <= this.policy.warningMs
          ? 'warning'
          : 'active';
    return { phase, remainingMs, jobRunning };
  }

  private owns(): boolean {
    return this.deps.storage.get('sessionId') === this.sessionId;
  }

  private deadline(): number {
    const { storage, now } = this.deps;
    let lastActivityAt = getNumber(storage, 'lastActivityAt');
    if (lastActivityAt === null) {
      lastActivityAt = now();
      storage.set('lastActivityAt', String(lastActivityAt));
    }
    return sessionDeadline(
      { lastActivityAt, lastJobAt: getNumber(storage, 'lastJobAt') },
      this.policy,
    );
  }

  private maybeBeat(now: number): void {
    const s = this.deps.storage;
    const lastActivityAt = getNumber(s, 'lastActivityAt') ?? 0;
    if (
      lastActivityAt > (getNumber(s, 'userBeatCovers') ?? 0) &&
      now - (getNumber(s, 'userBeatSentAt') ?? 0) >= USER_HEARTBEAT_INTERVAL_MS
    ) {
      void this.sendUserBeat(now);
    }
    if (
      this.deps.localJobCount() > 0 &&
      now - (getNumber(s, 'jobBeatSentAt') ?? 0) >= JOB_HEARTBEAT_INTERVAL_MS
    ) {
      void this.sendJobBeat(now);
    }
  }

  private async sendUserBeat(now: number): Promise<void> {
    if (this.userBeatInFlight) return;
    this.userBeatInFlight = true;
    const s = this.deps.storage;
    const previousCovers = s.get('userBeatCovers');
    const covers = s.get('lastActivityAt') ?? String(now);
    s.set('userBeatSentAt', String(now));
    s.set('userBeatCovers', covers);
    try {
      const result = await this.deps.beat('user');
      if (!result.ok && !result.idle && s.get('userBeatCovers') === covers) {
        if (previousCovers === null) s.remove('userBeatCovers');
        else s.set('userBeatCovers', previousCovers);
      }
      this.handle(result);
    } finally {
      this.userBeatInFlight = false;
    }
  }

  private async sendJobBeat(now: number): Promise<void> {
    if (this.jobBeatInFlight) return;
    this.jobBeatInFlight = true;
    this.deps.storage.set('jobBeatSentAt', String(now));
    try {
      const result = await this.deps.beat('job');
      if (result.ok) setMax(this.deps.storage, 'lastJobAt', now);
      this.handle(result);
    } finally {
      this.jobBeatInFlight = false;
    }
  }

  private handle(result: ServerResult): void {
    if (result.ok) {
      if (isValidPolicy(result.policy)) this.policy = result.policy;
    } else if (result.idle) {
      void this.expire();
    }
  }

  private async expire(): Promise<void> {
    if (this.expired) return;
    this.expired = true;
    if (this.owns()) this.deps.storage.set('expiredSession', this.sessionId);
    await this.deps.onExpire();
  }
}
