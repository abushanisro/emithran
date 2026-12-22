import { createHash } from 'node:crypto';

export const DEFAULT_REFUSED_SIGN_IN_LIMIT = 30;
const WINDOW_MS = 60_000;
export const MAX_LOGINS = 10_000;

export function refusedSignInLimit(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.AUTH_REFUSED_LIMIT_PER_MINUTE);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_REFUSED_SIGN_IN_LIMIT;
}

export class RefusedSignIns {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number = DEFAULT_REFUSED_SIGN_IN_LIMIT,
    private readonly now: () => number = Date.now,
  ) {}

  retryAfterSeconds(token: string): number {
    const window = this.windows.get(digest(token));
    if (!window || window.resetAt <= this.now() || window.count < this.limit) return 0;
    return Math.ceil((window.resetAt - this.now()) / 1000);
  }

  record(token: string): void {
    const key = digest(token);
    const now = this.now();
    const window = this.windows.get(key);
    if (window && window.resetAt > now) {
      window.count += 1;
      return;
    }
    if (this.windows.size >= MAX_LOGINS) {
      for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
      if (this.windows.size >= MAX_LOGINS) {
        const oldest = [...this.windows].find(([, w]) => w.count < this.limit);
        if (oldest) this.windows.delete(oldest[0]);
        else return;
      }
    }
    this.windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
  }
}

const digest = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
