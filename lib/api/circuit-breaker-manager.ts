'use client';

import { logger } from '@/lib/utils/logger';

class CircuitBreakerManager {
  private static instance: CircuitBreakerManager;
  private apiClientResetFn: (() => void) | null = null;

  private constructor() {
    // Simplified initialization - no auth coordination needed
  }

  static getInstance(): CircuitBreakerManager {
    if (!CircuitBreakerManager.instance) {
      CircuitBreakerManager.instance = new CircuitBreakerManager();
    }
    return CircuitBreakerManager.instance;
  }

  registerResetFunction(resetFn: () => void): void {
    this.apiClientResetFn = resetFn;
  }

  resetCircuitBreaker(reason: string): void {
    if (this.apiClientResetFn) {
      logger.info('Resetting circuit breaker', { reason }, 'CircuitBreakerManager');
      this.apiClientResetFn();
    }
  }

  forceReset(): void {
    this.resetCircuitBreaker('manual_force_reset');
  }
}

export const circuitBreakerManager = CircuitBreakerManager.getInstance();
