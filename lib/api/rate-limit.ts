export interface RateLimitInfo {
  limit?: number;
  remaining?: number;
  reset?: number;
  retryAfter?: number;
  retryAfterDate?: Date;
}

export interface RateLimitState {
  endpoint: string;
  limit: number;
  remaining: number;
  resetTime: number;
  retryAfter: number | null;
  throttled: boolean;
  lastUpdate: number;
}

export interface TokenBucketConfig {
  capacity: number;
  refillRate: number;
  refillInterval: number;
}

export class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(private config: TokenBucketConfig) {
    this.tokens = config.capacity;
    this.lastRefill = Date.now();
  }

  tryConsume(tokens: number = 1): boolean {
    this.refill();

    if (this.tokens >= tokens) {
      this.tokens -= tokens;
      return true;
    }

    return false;
  }

  hasTokens(tokens: number = 1): boolean {
    this.refill();
    return this.tokens >= tokens;
  }

  getTokens(): number {
    this.refill();
    return this.tokens;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;

    if (elapsed > this.config.refillInterval) {
      const tokensToAdd =
        (elapsed / this.config.refillInterval) *
        ((this.config.refillRate * this.config.refillInterval) / 1000);
      this.tokens = Math.min(this.config.capacity, this.tokens + tokensToAdd);
      this.lastRefill = now;
    }
  }

  reset(): void {
    this.tokens = this.config.capacity;
    this.lastRefill = Date.now();
  }

  getTimeUntilToken(): number {
    if (this.hasTokens()) return 0;

    const tokensNeeded = 1 - this.tokens;
    const timePerToken = 1000 / this.config.refillRate;
    return Math.ceil(tokensNeeded * timePerToken);
  }
}

export class RateLimitManager {
  private rateLimits = new Map<string, RateLimitState>();
  private tokenBuckets = new Map<string, TokenBucket>();
  private globalBucket: TokenBucket;

  constructor(
    private defaultBucketConfig: TokenBucketConfig = {
      capacity: 100,
      refillRate: 10,
      refillInterval: 1000,
    },
  ) {
    this.globalBucket = new TokenBucket({
      capacity: 1000,
      refillRate: 100,
      refillInterval: 1000,
    });
  }

  parseRateLimitHeaders(headers: Headers): RateLimitInfo {
    const info: RateLimitInfo = {};

    const limit = headers.get('X-RateLimit-Limit');
    if (limit) info.limit = parseInt(limit, 10);

    const remaining = headers.get('X-RateLimit-Remaining');
    if (remaining) info.remaining = parseInt(remaining, 10);

    const reset = headers.get('X-RateLimit-Reset');
    if (reset) info.reset = parseInt(reset, 10);

    const retryAfter = headers.get('Retry-After');
    if (retryAfter) {
      const retryAfterNum = parseInt(retryAfter, 10);
      if (!isNaN(retryAfterNum)) {
        info.retryAfter = retryAfterNum;
      } else {
        const date = new Date(retryAfter);
        if (!isNaN(date.getTime())) {
          info.retryAfterDate = date;
          info.retryAfter = Math.ceil((date.getTime() - Date.now()) / 1000);
        }
      }
    }

    return info;
  }

  updateFromHeaders(endpoint: string, headers: Headers): void {
    const info = this.parseRateLimitHeaders(headers);
    if (!info.limit && !info.remaining && !info.retryAfter) {
      return;
    }

    const state: RateLimitState = {
      endpoint,
      limit: info.limit || 100,
      remaining: info.remaining ?? 100,
      resetTime: info.reset ? info.reset * 1000 : Date.now() + 60000,
      retryAfter: info.retryAfter ?? null,
      throttled: info.retryAfter ? true : false,
      lastUpdate: Date.now(),
    };

    this.rateLimits.set(endpoint, state);

    if (state.throttled && state.retryAfter) {
      const bucket = this.getOrCreateBucket(endpoint);
      bucket.tryConsume(this.defaultBucketConfig.capacity);
    }
  }

  isRateLimited(endpoint: string): boolean {
    const state = this.rateLimits.get(endpoint);
    if (!state) return false;

    if (state.throttled && state.retryAfter) {
      const retryTime = state.lastUpdate + state.retryAfter * 1000;
      if (Date.now() < retryTime) {
        return true;
      } else {
        state.throttled = false;
        state.retryAfter = null;
      }
    }

    if (state.remaining <= 0 && Date.now() < state.resetTime) {
      return true;
    }

    const bucket = this.getOrCreateBucket(endpoint);
    if (!bucket.hasTokens()) {
      return true;
    }

    return false;
  }

  tryAcquire(endpoint: string): boolean {
    if (!this.globalBucket.tryConsume()) {
      return false;
    }

    const state = this.rateLimits.get(endpoint);
    if (state) {
      if (state.throttled && state.retryAfter) {
        const retryTime = state.lastUpdate + state.retryAfter * 1000;
        if (Date.now() < retryTime) {
          return false;
        }
      }

      if (state.remaining <= 0 && Date.now() < state.resetTime) {
        return false;
      }
    }

    const bucket = this.getOrCreateBucket(endpoint);
    return bucket.tryConsume();
  }

  getWaitTime(endpoint: string): number {
    const state = this.rateLimits.get(endpoint);

    if (state?.throttled && state.retryAfter) {
      const retryTime = state.lastUpdate + state.retryAfter * 1000;
      const wait = retryTime - Date.now();
      if (wait > 0) return wait;
    }

    if (state && state.remaining <= 0) {
      const wait = state.resetTime - Date.now();
      if (wait > 0) return wait;
    }

    const bucket = this.getOrCreateBucket(endpoint);
    const tokenWait = bucket.getTimeUntilToken();
    if (tokenWait > 0) return tokenWait;

    const globalWait = this.globalBucket.getTimeUntilToken();
    return globalWait;
  }

  getState(endpoint: string): RateLimitState | null {
    return this.rateLimits.get(endpoint) || null;
  }

  private getOrCreateBucket(endpoint: string): TokenBucket {
    let bucket = this.tokenBuckets.get(endpoint);
    if (!bucket) {
      bucket = new TokenBucket(this.defaultBucketConfig);
      this.tokenBuckets.set(endpoint, bucket);
    }
    return bucket;
  }

  setBucketConfig(endpoint: string, config: Partial<TokenBucketConfig>): void {
    const fullConfig = { ...this.defaultBucketConfig, ...config };
    this.tokenBuckets.set(endpoint, new TokenBucket(fullConfig));
  }

  reset(endpoint: string): void {
    this.rateLimits.delete(endpoint);
    const bucket = this.tokenBuckets.get(endpoint);
    if (bucket) {
      bucket.reset();
    }
  }

  resetAll(): void {
    this.rateLimits.clear();
    this.tokenBuckets.clear();
    this.globalBucket.reset();
  }

  getStats(): {
    endpoints: number;
    throttledEndpoints: number;
    globalTokens: number;
    rateLimits: Array<{
      endpoint: string;
      remaining: number;
      limit: number;
      throttled: boolean;
    }>;
  } {
    const throttledEndpoints = Array.from(this.rateLimits.values()).filter(
      (state) => state.throttled || state.remaining <= 0,
    );

    return {
      endpoints: this.rateLimits.size,
      throttledEndpoints: throttledEndpoints.length,
      globalTokens: this.globalBucket.getTokens(),
      rateLimits: Array.from(this.rateLimits.values()).map((state) => ({
        endpoint: state.endpoint,
        remaining: state.remaining,
        limit: state.limit,
        throttled: state.throttled,
      })),
    };
  }

  handle429(endpoint: string, headers: Headers, attemptNumber: number): number {
    this.updateFromHeaders(endpoint, headers);

    const state = this.rateLimits.get(endpoint);
    if (state?.retryAfter) {
      return state.retryAfter * 1000;
    }

    const baseDelay = 1000;
    const maxDelay = 60000;
    const delay = Math.min(baseDelay * Math.pow(2, attemptNumber - 1), maxDelay);

    const jitter = Math.random() * 0.3 * delay;
    return delay + jitter;
  }
}

export const rateLimitManager = new RateLimitManager();

export interface RateLimitMiddleware {
  beforeRequest: (endpoint: string) => Promise<{ allowed: boolean; waitTime?: number }>;

  afterResponse: (endpoint: string, headers: Headers) => void;

  handle429: (endpoint: string, headers: Headers, attemptNumber: number) => number;
}

export function createRateLimitMiddleware(
  manager: RateLimitManager = rateLimitManager,
): RateLimitMiddleware {
  return {
    async beforeRequest(endpoint) {
      const isLimited = manager.isRateLimited(endpoint);
      if (!isLimited && manager.tryAcquire(endpoint)) {
        return { allowed: true };
      }

      const waitTime = manager.getWaitTime(endpoint);
      return { allowed: false, waitTime };
    },

    afterResponse(endpoint, headers) {
      manager.updateFromHeaders(endpoint, headers);
    },

    handle429(endpoint, headers, attemptNumber) {
      return manager.handle429(endpoint, headers, attemptNumber);
    },
  };
}
