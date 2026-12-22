export enum CircuitBreakerState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN',
}

export interface CircuitBreakerOptions {
  failureThreshold: number;
  successThreshold: number;
  timeout: number;
  rollingWindowSize: number;
}

export interface CircuitBreakerMetrics {
  state: CircuitBreakerState;
  failures: number;
  successes: number;
  lastFailureTime: number | null;
  nextAttemptTime: number | null;
  totalRequests: number;
  rejectedRequests: number;
}

export class CircuitBreaker {
  private state: CircuitBreakerState = CircuitBreakerState.CLOSED;
  private failures: number = 0;
  private successes: number = 0;
  private lastFailureTime: number | null = null;
  private nextAttemptTime: number | null = null;
  private recentResults: boolean[] = [];
  private totalRequests: number = 0;
  private rejectedRequests: number = 0;

  constructor(private options: CircuitBreakerOptions) {}

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === CircuitBreakerState.OPEN) {
      if (Date.now() >= (this.nextAttemptTime || 0)) {
        this.state = CircuitBreakerState.HALF_OPEN;
        this.successes = 0;
      } else {
        this.rejectedRequests++;
        throw new CircuitBreakerError(
          'Circuit breaker is OPEN - service is temporarily unavailable',
          this.getMetrics(),
        );
      }
    }

    this.totalRequests++;

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      if (this.isInfrastructureFailure(error)) {
        this.onFailure();
      } else {
        this.onSuccess();
      }
      throw error;
    }
  }

  private isInfrastructureFailure(error: any): boolean {
    if (
      error instanceof TypeError &&
      String(error.message || '').includes('Failed to fetch')
    ) {
      return true;
    }

    if (error instanceof DOMException && error.name === 'AbortError') {
      return true;
    }

    if (error?.statusCode) {
      const statusCode = error.statusCode;

      if (statusCode >= 500 && statusCode < 600) {
        return true;
      }

      if (statusCode >= 400 && statusCode < 500) {
        return false;
      }
    }

    return true;
  }

  private onSuccess(): void {
    this.failures = 0;
    this.addResult(true);

    if (this.state === CircuitBreakerState.HALF_OPEN) {
      this.successes++;
      if (this.successes >= this.options.successThreshold) {
        this.reset();
      }
    }
  }

  private onFailure(): void {
    this.lastFailureTime = Date.now();
    this.addResult(false);

    this.failures++;
    this.successes = 0;

    if (this.state === CircuitBreakerState.HALF_OPEN) {
      this.open();
    } else if (this.failures >= this.options.failureThreshold) {
      this.open();
    }
  }

  private open(): void {
    this.state = CircuitBreakerState.OPEN;
    this.nextAttemptTime = Date.now() + this.options.timeout;
  }

  private reset(): void {
    this.state = CircuitBreakerState.CLOSED;
    this.failures = 0;
    this.successes = 0;
    this.lastFailureTime = null;
    this.nextAttemptTime = null;
  }

  resetOnHealthy(): void {
    if (this.state === CircuitBreakerState.OPEN) {
      this.reset();
    }
  }

  private addResult(success: boolean): void {
    this.recentResults.push(success);
    if (this.recentResults.length > this.options.rollingWindowSize) {
      this.recentResults.shift();
    }
  }

  getMetrics(): CircuitBreakerMetrics {
    return {
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      lastFailureTime: this.lastFailureTime,
      nextAttemptTime: this.nextAttemptTime,
      totalRequests: this.totalRequests,
      rejectedRequests: this.rejectedRequests,
    };
  }

  getFailureRate(): number {
    if (this.recentResults.length === 0) return 0;
    const failures = this.recentResults.filter((r) => !r).length;
    return failures / this.recentResults.length;
  }

  forceReset(): void {
    this.reset();
    this.recentResults = [];
    this.totalRequests = 0;
    this.rejectedRequests = 0;
  }

  getState(): CircuitBreakerState {
    return this.state;
  }
}

export class CircuitBreakerError extends Error {
  constructor(
    message: string,
    public metrics: CircuitBreakerMetrics,
  ) {
    super(message);
    this.name = 'CircuitBreakerError';
  }
}
