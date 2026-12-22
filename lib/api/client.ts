import { config as appConfig } from '../config';
import { apiConfig } from './config';
import { fromProblemDetails, isProblemContentType } from './problem-details';
import {
  SESSION_IDLE_TIMEOUT_CODE,
  SESSION_IDLE_TIMEOUT_EVENT,
  isSessionIdleBody,
} from '../auth/session-idle/policy';

import { CircuitBreaker, CircuitBreakerError } from './circuit-breaker';
import { requestMetrics } from './request-metrics';
import {
  traceManager,
  createRequestTrace,
  requestTraceHeaders,
  generateSpanId,
} from './distributed-tracing';
import type { Span } from './distributed-tracing';
import { idempotencyManager, createIdempotencyMiddleware } from './idempotency';
import type { IdempotencyOptions } from './idempotency';
import { createRateLimitMiddleware } from './rate-limit';
import { healthCheckManager, ServiceStatus } from './health-check';
import { envValidator } from '../config/env-validator';
import { logger } from '../utils/logger';
import { appReadiness, AppReadinessState } from '../core/app-readiness';

import { circuitBreakerManager } from './circuit-breaker-manager';

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: any;
  params?: Record<string, any>;
  headers?: Record<string, string>;
  cache?: RequestCache;
  retry?: boolean;
  timeout?: number;
  silent?: boolean;
  signal?: AbortSignal;
  priority?: 'low' | 'normal' | 'high';
  bypassCircuitBreaker?: boolean;
  idempotency?: IdempotencyOptions;
  tracing?: boolean;
  rateLimitAware?: boolean;
};

export type ApiResponse<T> = {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: any;
  };
  metadata: {
    timestamp: string;
    requestId?: string;
  };
};

export type RequestInterceptor = (
  config: RequestConfig,
) => RequestConfig | Promise<RequestConfig>;
export type ResponseInterceptor = (response: any) => any | Promise<any>;

export type RequestConfig = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
  endpoint?: string;
};

class ApiClient {
  private baseUrl: string;
  private requestInterceptors: RequestInterceptor[] = [];
  private responseInterceptors: ResponseInterceptor[] = [];
  private pendingRequests = new Map<string, Promise<any>>();
  private circuitBreaker: CircuitBreaker;
  private idempotencyMiddleware = createIdempotencyMiddleware();
  private rateLimitMiddleware = createRateLimitMiddleware();

  constructor() {
    this.baseUrl = apiConfig.endpoints.api.v1;

    this.circuitBreaker = new CircuitBreaker({
      failureThreshold: appConfig.api.circuitBreaker.failureThreshold,
      successThreshold: appConfig.api.circuitBreaker.successThreshold,
      timeout: appConfig.api.circuitBreaker.timeout,
      rollingWindowSize: appConfig.api.circuitBreaker.rollingWindowSize,
    });

    circuitBreakerManager.registerResetFunction(() => {
      this.circuitBreaker.forceReset();
    });

    if (typeof window !== 'undefined') {
      this.initializeHealthCheck();

      healthCheckManager.startMonitoring(apiConfig.endpoints.gateway);

      healthCheckManager.addListener((health) => {
        envValidator.setApiReachable(health.status !== ServiceStatus.UNHEALTHY);

        if (health.status === ServiceStatus.HEALTHY) {
          appReadiness.setBackendReady();
          this.circuitBreaker.resetOnHealthy();
        } else if (health.status === ServiceStatus.UNHEALTHY) {
          appReadiness.resetBackend();
        }
      });
    }

    traceManager.addSpanListener((span) => {
      logger.debug(
        span.name,
        {
          duration: `${span.duration}ms`,
          traceId: span.traceId,
          spanId: span.spanId,
          status: span.status,
        },
        'Trace',
      );
    });
  }

  private async initializeHealthCheck(): Promise<void> {
    try {
      const result = await healthCheckManager.performHealthCheck(
        apiConfig.endpoints.gateway,
      );
      envValidator.setApiReachable(result.status !== ServiceStatus.UNHEALTHY);
    } catch (error) {
      envValidator.setApiReachable(false);
    }
  }

  private shouldBypassForAuth(endpoint: string): boolean {
    if (endpoint === '/health' || endpoint.includes('/health')) {
      return true;
    }

    if (endpoint.includes('/projects?limit=1')) {
      return true;
    }

    const readinessState = appReadiness.getState();

    if (readinessState === 'AUTH_INITIALIZING' || readinessState === 'BOOTING') {
      return true;
    }

    if (readinessState === 'AUTH_READY') {
      return true;
    }

    return false;
  }

  addRequestInterceptor(interceptor: RequestInterceptor) {
    this.requestInterceptors.push(interceptor);
  }

  addResponseInterceptor(interceptor: ResponseInterceptor) {
    this.responseInterceptors.push(interceptor);
  }

  private async sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private getCacheKey(endpoint: string, options: RequestOptions): string {
    return `${options.method || 'GET'}:${endpoint}:${JSON.stringify(options.body || {})}:${JSON.stringify(options.params || {})}`;
  }

  private getTimeout(endpoint: string, method: string, customTimeout?: number): number {
    if (customTimeout !== undefined) {
      return customTimeout;
    }

    const endpointTimeout = appConfig.api.endpointTimeouts[endpoint];
    if (endpointTimeout) {
      return endpointTimeout;
    }

    if (
      appConfig.api.adaptiveTimeouts.enabled &&
      appConfig.api.adaptiveTimeouts.useHistoricalData
    ) {
      const recommendedTimeout = requestMetrics.getRecommendedTimeout(
        endpoint,
        method,
        appConfig.api.timeout,
      );
      return Math.min(
        Math.max(recommendedTimeout, appConfig.api.adaptiveTimeouts.minTimeout),
        appConfig.api.adaptiveTimeouts.maxTimeout,
      );
    }

    return appConfig.api.timeout;
  }

  private shouldRetry(
    error: any,
    attemptNumber: number,
    retry: boolean,
    priority: RequestOptions['priority'] = 'normal',
  ): boolean {
    if (!retry) return false;

    let maxAttempts = appConfig.api.retryAttempts;
    if (priority === 'high') {
      maxAttempts = Math.min(appConfig.api.retryAttempts + 2, 5);
    } else if (priority === 'low') {
      maxAttempts = Math.max(appConfig.api.retryAttempts - 1, 1);
    }

    if (attemptNumber >= maxAttempts) return false;

    if (error instanceof ApiError) {
      return (
        error.statusCode >= 500 ||
        error.statusCode === 0 ||
        (error.statusCode === 408 && appConfig.api.retryTimeoutErrors)
      );
    }

    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return appConfig.api.retryTimeoutErrors;
    }

    if (error instanceof TypeError) {
      return true;
    }

    return false;
  }

  private getBackoffDelay(
    attemptNumber: number,
    priority: RequestOptions['priority'] = 'normal',
  ): number {
    let baseDelay = appConfig.api.retryDelay;

    if (priority === 'high') {
      baseDelay = Math.max(baseDelay / 2, 250);
    } else if (priority === 'low') {
      baseDelay = baseDelay * 1.5;
    }

    const exponentialDelay = baseDelay * Math.pow(2, attemptNumber - 1);
    const jitter = Math.random() * 0.3 * exponentialDelay;
    const delay = exponentialDelay + jitter;

    return Math.min(delay, appConfig.api.maxRetryDelay);
  }

  private getEnhancedErrorMessage(
    errorCode: string | null,
    originalMessage: string,
  ): string {
    const errorMap: Record<string, string> = {
      NETWORK_ERROR:
        'Network connection failed. Please check your internet connection and try again.',
      BACKEND_UNREACHABLE:
        'Service temporarily unavailable. Please try again in a moment.',
      CIRCUIT_BREAKER_OPEN:
        'Service experiencing high load. Please wait a moment before trying again.',
      AUTH_FAILED: 'Authentication failed. Please sign in again.',
      AUTH_INITIALIZING: 'Authentication in progress. Please wait a moment.',
      TIMEOUT_ERROR: 'Request timed out. The operation is taking longer than expected.',
      RATE_LIMITED: 'Too many requests. Please wait before trying again.',
      FORBIDDEN: 'Access denied. You do not have permission to perform this action.',
      NOT_FOUND: 'Requested resource not found.',
      VALIDATION_ERROR: 'Invalid request data. Please check your input.',
      SERVER_ERROR: 'Internal server error. Please try again later.',
      SERVICE_UNAVAILABLE: 'Service temporarily unavailable. Please try again later.',
    };

    return errorMap[errorCode || ''] || originalMessage || 'An unexpected error occurred';
  }

  getCircuitBreakerMetrics() {
    return this.circuitBreaker.getMetrics();
  }

  getRequestMetrics() {
    return requestMetrics.getGlobalMetrics();
  }

  resetCircuitBreaker() {
    this.circuitBreaker.forceReset();
  }

  getServiceHealth() {
    return healthCheckManager.getHealth();
  }

  isServiceAvailable(): boolean {
    return healthCheckManager.isAvailable();
  }

  private async request<T>(
    endpoint: string,
    options: RequestOptions = {},
  ): Promise<T | null> {
    return this.executeRequest(endpoint, options);
  }

  private async executeRequest<T>(
    endpoint: string,
    options: RequestOptions = {},
  ): Promise<T | null> {
    const {
      method = 'GET',
      body,
      params,
      headers = {},
      cache,
      retry = true,
      timeout: customTimeout,
      silent = false,
      signal: customSignal,
      priority = 'normal',
      bypassCircuitBreaker = false,
      idempotency,
      tracing = true,
      rateLimitAware = true,
    } = options;

    if (rateLimitAware) {
      const rateLimitCheck = await this.rateLimitMiddleware.beforeRequest(endpoint);
      if (!rateLimitCheck.allowed && rateLimitCheck.waitTime) {
        if (silent) return null;

        throw new ApiError(
          `Rate limit exceeded. Please retry after ${Math.ceil(rateLimitCheck.waitTime / 1000)}s`,
          429,
          'RATE_LIMIT_EXCEEDED',
          { waitTime: rateLimitCheck.waitTime, endpoint },
        );
      }
    }

    let idempotencyHeaders: Record<string, string> = {};
    if (idempotencyManager.shouldUseIdempotency(method, idempotency)) {
      const {
        headers: idemHeaders,
        shouldProceed,
        cachedResponse,
      } = await this.idempotencyMiddleware.beforeRequest(
        endpoint,
        method,
        body,
        idempotency,
      );

      idempotencyHeaders = idemHeaders;

      if (!shouldProceed && cachedResponse) {
        logger.debug('Returning cached idempotent response', { method, endpoint }, 'API');
        return cachedResponse as T;
      }
    }

    const timeout = this.getTimeout(endpoint, method, customTimeout);

    let url = `${this.baseUrl}${endpoint}`;

    if (params) {
      const queryParams = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          queryParams.append(key, String(value));
        }
      });
      const queryString = queryParams.toString();
      if (queryString) {
        url += `?${queryString}`;
      }
    }

    if (method === 'GET') {
      const cacheKey = this.getCacheKey(endpoint, options);
      const pendingRequest = this.pendingRequests.get(cacheKey);
      if (pendingRequest) {
        return pendingRequest;
      }
    }

    const requestTrace = createRequestTrace();

    const executeRequest = async (attemptNumber = 1): Promise<T | null> => {
      const tracker = requestMetrics.startRequest(endpoint, method);

      let traceSpan: Span | null = null;
      if (tracing) {
        traceSpan = traceManager.startSpan(
          `${method} ${endpoint}`,
          {
            'http.method': method,
            'http.url': url,
            'http.target': endpoint,
            'http.retry_count': attemptNumber - 1,
          },
          requestTrace.traceId,
        );
      }

      if (body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }

      if (tracing) {
        Object.assign(
          headers,
          requestTraceHeaders(requestTrace, traceSpan?.spanId ?? generateSpanId()),
        );
      }

      Object.assign(headers, idempotencyHeaders);

      let requestConfig: RequestConfig = { url, method, headers, body, endpoint };
      for (const interceptor of this.requestInterceptors) {
        requestConfig = await interceptor(requestConfig);
      }

      const abortController = new AbortController();
      const timeoutId = setTimeout(() => {
        abortController.abort(new Error(`Request timeout after ${timeout}ms`));
      }, timeout);

      if (customSignal) {
        customSignal.addEventListener('abort', () => abortController.abort());
      }

      const requestInit: RequestInit = {
        method: requestConfig.method,
        headers: requestConfig.headers,
        cache: cache || (method === 'GET' ? 'default' : 'no-store'),
        signal: abortController.signal,
      };

      if (requestConfig.body) {
        requestInit.body = JSON.stringify(requestConfig.body);
      }

      try {
        const startTime = Date.now();

        const fetchPromise = fetch(requestConfig.url, requestInit);
        const timeoutPromise = new Promise<never>((_, reject) => {
          setTimeout(() => {
            reject(new DOMException(`Request timeout after ${timeout}ms`, 'AbortError'));
          }, timeout + 50);
        });

        const response = await Promise.race([fetchPromise, timeoutPromise]);
        const responseTime = Date.now() - startTime;
        clearTimeout(timeoutId);

        let data: ApiResponse<T>;
        const contentType = response.headers.get('content-type');

        let responseText: string;
        try {
          responseText = await response.text();
        } catch (textError) {
          throw new Error(
            `Failed to read response: ${textError instanceof Error ? textError.message : 'Unknown error'}`,
          );
        }

        try {
          if (
            response.status === 201 &&
            (!responseText || responseText.trim().length === 0)
          ) {
            data = {
              success: true,
              data: { message: 'Operation completed successfully' } as any,
              metadata: { timestamp: new Date().toISOString() },
            };
          } else if (isProblemContentType(contentType) && responseText.trim()) {
            data = fromProblemDetails(JSON.parse(responseText));
          } else if (
            contentType &&
            contentType.includes('application/json') &&
            responseText.trim()
          ) {
            data = JSON.parse(responseText);
          } else if (responseText.trim()) {
            data = {
              success: response.ok,
              data: responseText as any,
              metadata: { timestamp: new Date().toISOString() },
            };
          } else {
            data = {
              success: response.ok,
              data: response.ok
                ? { message: 'Operation completed successfully' }
                : (null as any),
              metadata: { timestamp: new Date().toISOString() },
            };
          }
        } catch (parseError) {
          data = {
            success: false,
            error: {
              code: 'PARSE_ERROR',
              message: `Failed to parse JSON response: ${parseError instanceof Error ? parseError.message : 'Unknown error'}`,
              details: {
                contentType,
                status: response.status,
                statusText: response.statusText,
                responsePreview: responseText.substring(0, 200),
              },
            },
            metadata: { timestamp: new Date().toISOString() },
          };
        }

        let responseData = data;
        for (const interceptor of this.responseInterceptors) {
          responseData = await interceptor(responseData);
        }

        if (!response.ok) {
          if (response.status === 401 && isSessionIdleBody(data)) {
            tracker.recordError(401, SESSION_IDLE_TIMEOUT_CODE);
            if (typeof window !== 'undefined')
              window.dispatchEvent(new Event(SESSION_IDLE_TIMEOUT_EVENT));
            if (silent) return null;
            throw new ApiError(
              'Your session ended after 30 minutes of inactivity. Please sign in again.',
              401,
              SESSION_IDLE_TIMEOUT_CODE,
              { needsAuth: true },
            );
          }

          if (response.status === 401) {
            tracker.recordError(401, 'UNAUTHORIZED');
            if (silent) return null;

            throw new ApiError(
              'Authentication required. Please log in.',
              401,
              'UNAUTHORIZED',
              { needsAuth: true },
            );
          }
          tracker.recordError(response.status, data.error?.code || 'HTTP_ERROR');

          if (silent) {
            return null;
          }

          const rawMessage = (data as any).message;
          const extractedMessage =
            data.error?.message ||
            (Array.isArray(rawMessage) ? rawMessage.join('. ') : rawMessage) ||
            `Request failed with status ${response.status}`;
          throw new ApiError(
            extractedMessage,
            response.status,
            data.error?.code,
            data.error?.details,
          );
        }

        if (!data.success) {
          tracker.recordError(response.status, 'API_ERROR');

          if (silent) {
            return null;
          }

          throw new ApiError(
            data.error?.message || 'Request failed',
            response.status,
            data.error?.code,
          );
        }

        if (rateLimitAware) {
          this.rateLimitMiddleware.afterResponse(endpoint, response.headers);
        }

        const serverStatus = response.headers.get('X-Server-Status');
        if (serverStatus === 'degraded' || serverStatus === 'overloaded') {
          if (traceSpan) {
            traceManager.addSpanAttributes(traceSpan.spanId, {
              'server.status': serverStatus,
              'server.hint': 'degraded_performance',
            });
          }
        }

        const backendSLA = response.headers.get('X-Expected-Response-Time');
        if (backendSLA) {
          const expectedMs = parseInt(backendSLA, 10);
          if (!isNaN(expectedMs) && traceSpan) {
            traceManager.addSpanAttributes(traceSpan.spanId, {
              'backend.sla.expected_ms': expectedMs,
              'backend.sla.actual_ms': responseTime,
              'backend.sla.met': responseTime <= expectedMs,
            });
          }
        }

        tracker.recordSuccess(response.status);

        if (
          !appReadiness.isReady() &&
          appReadiness.getState() === AppReadinessState.AUTH_INITIALIZING
        ) {
          appReadiness.setAuthValidated();
        }

        if (traceSpan) {
          traceManager.addSpanAttributes(traceSpan.spanId, {
            'http.status_code': response.status,
            'http.response_time_ms': responseTime,
          });
          traceManager.endSpan(traceSpan.spanId, 'success');
        }

        if (idempotencyHeaders['Idempotency-Key']) {
          this.idempotencyMiddleware.afterRequest(
            idempotencyHeaders['Idempotency-Key'],
            responseData.data,
          );
        }

        logger.debug(
          `${method} ${endpoint}`,
          {
            status: response.status,
            responseTime: `${responseTime}ms`,
            attempt: attemptNumber,
            timeout: `${timeout}ms`,
          },
          'API',
        );

        return responseData.data as T;
      } catch (error) {
        clearTimeout(timeoutId);

        if (idempotencyHeaders['Idempotency-Key']) {
          this.idempotencyMiddleware.onError(idempotencyHeaders['Idempotency-Key']);
        }

        if (error instanceof DOMException && error.name === 'AbortError') {
          if (customSignal?.aborted) {
            tracker.recordCancellation();
            if (traceSpan) {
              traceManager.endSpan(traceSpan.spanId, 'error', 'Request cancelled');
            }
            if (silent) return null;
            throw new ApiError('Request was cancelled', 499, 'REQUEST_CANCELLED');
          }

          tracker.recordTimeout();

          if (traceSpan) {
            traceManager.addSpanAttributes(traceSpan.spanId, {
              'error.type': 'timeout',
              'http.timeout_ms': timeout,
            });
            traceManager.endSpan(traceSpan.spanId, 'error', 'Request timeout');
          }

          if (this.shouldRetry(error, attemptNumber, retry, priority)) {
            const backoffMs = this.getBackoffDelay(attemptNumber, priority);
            logger.warn(
              'Request timeout, retrying',
              {
                method,
                endpoint,
                backoffMs,
                attempt: attemptNumber,
                maxAttempts: appConfig.api.retryAttempts,
                timeout: `${timeout}ms`,
              },
              'API',
            );
            tracker.incrementRetry();
            await this.sleep(backoffMs);
            return executeRequest(attemptNumber + 1);
          }

          if (silent) return null;

          const metrics = requestMetrics.getEndpointMetrics(endpoint, method);
          const errorDetails = {
            timeout,
            attemptNumber,
            endpoint,
            method,
            avgResponseTime: metrics?.averageResponseTime,
            p95ResponseTime: metrics?.p95ResponseTime,
            timeoutRate: metrics ? metrics.timeoutCount / metrics.totalRequests : 0,
          };

          throw new ApiError(
            `Request timeout after ${timeout}ms - the server did not respond in time`,
            408,
            'TIMEOUT_ERROR',
            errorDetails,
          );
        }

        if (error instanceof ApiError) {
          if (traceSpan) {
            traceManager.addSpanAttributes(traceSpan.spanId, {
              'error.type': error.code || 'api_error',
              'error.message': String(error.message || 'Unknown error'),
              'http.status_code': error.statusCode,
            });
            traceManager.endSpan(
              traceSpan.spanId,
              'error',
              String(error.message || 'Unknown error'),
            );
          }

          if (error.statusCode === 429 && rateLimitAware) {
            const backoffMs = this.rateLimitMiddleware.handle429(
              endpoint,
              new Headers(),
              attemptNumber,
            );
            if (this.shouldRetry(error, attemptNumber, retry, priority)) {
              logger.warn(
                'Rate limited, retrying',
                {
                  endpoint,
                  backoffMs,
                  attempt: attemptNumber,
                },
                'API',
              );
              tracker.incrementRetry();
              await this.sleep(backoffMs);
              return executeRequest(attemptNumber + 1);
            }
          }

          if (this.shouldRetry(error, attemptNumber, retry, priority)) {
            const backoffMs = this.getBackoffDelay(attemptNumber, priority);
            logger.warn(
              'Request failed, retrying',
              {
                statusCode: error.statusCode,
                backoffMs,
                attempt: attemptNumber,
                maxAttempts: appConfig.api.retryAttempts,
              },
              'API',
            );
            tracker.incrementRetry();
            await this.sleep(backoffMs);
            return executeRequest(attemptNumber + 1);
          }

          if (silent) {
            return null;
          }
          throw error;
        }

        if (error instanceof TypeError) {
          let errorCode: string;
          let errorMessage: string;

          if (String(error.message || '').includes('Failed to fetch')) {
            const readinessState = appReadiness.getState();
            const isLocalhost = url.includes('localhost') || url.includes('127.0.0.1');
            const authConfirmed =
              readinessState === 'AUTH_READY' ||
              readinessState === 'BACKEND_READY' ||
              readinessState === 'READY';

            if (readinessState === 'BOOTING' || readinessState === 'AUTH_INITIALIZING') {
              errorCode = 'AUTH_INITIALIZING';
              errorMessage = 'Request made during auth initialization. Please wait...';
            } else if (authConfirmed && isLocalhost) {
              errorCode = 'BACKEND_UNREACHABLE';
              errorMessage =
                'Connection failed - check if backend server is running and accessible.';
            } else if (authConfirmed) {
              errorCode = 'NETWORK_ERROR';
              errorMessage = `Network error - please check your connection to ${url}`;
            } else {
              errorCode = 'AUTH_EXPIRED';
              errorMessage = 'Session expired. Please sign in again.';
            }
          } else if (
            String(error.message || '').includes('aborted') ||
            String(error.message || '').includes('cancelled')
          ) {
            errorCode = 'REQUEST_ABORTED_OR_BLOCKED';
            errorMessage = 'Request was aborted or blocked';
          } else if (String(error.message || '').includes('timeout')) {
            errorCode = 'TIMEOUT_ERROR';
            errorMessage = 'Request timed out';
          } else {
            errorCode = 'REQUEST_ERROR';
            errorMessage = `Request failed: ${String(error.message || 'Unknown error')}`;
          }

          tracker.recordError(0, errorCode);

          if (traceSpan) {
            traceManager.addSpanAttributes(traceSpan.spanId, {
              'error.type': String(errorCode || 'unknown_error').toLowerCase(),
              'error.message': String(error.message || 'Unknown error'),
            });
            traceManager.endSpan(traceSpan.spanId, 'error', errorMessage);
          }

          if (
            (errorCode === 'NETWORK_ERROR' ||
              errorCode === 'AUTH_INITIALIZING' ||
              errorCode === 'BACKEND_UNREACHABLE') &&
            this.shouldRetry(error, attemptNumber, retry, priority)
          ) {
            const backoffMs = this.getBackoffDelay(attemptNumber, priority);
            logger.warn(
              'Network error, retrying',
              {
                backoffMs,
                attempt: attemptNumber,
                maxAttempts: appConfig.api.retryAttempts,
              },
              'API',
            );
            tracker.incrementRetry();
            await this.sleep(backoffMs);
            return executeRequest(attemptNumber + 1);
          }

          if (silent) return null;

          const enhancedErrorMessage = this.getEnhancedErrorMessage(
            errorCode,
            errorMessage,
          );
          throw new ApiError(
            enhancedErrorMessage,
            0,
            String(errorCode || 'UNKNOWN_ERROR'),
          );
        }

        if (silent) {
          return null;
        }

        tracker.recordError(500, 'UNEXPECTED_ERROR');

        if (traceSpan) {
          traceManager.addSpanAttributes(traceSpan.spanId, {
            'error.type': 'unexpected_error',
            'error.message': error instanceof Error ? error.message : String(error),
            'error.stack': error instanceof Error ? error.stack : undefined,
          });
          traceManager.endSpan(traceSpan.spanId, 'error', 'Unexpected error');
        }

        throw new ApiError('An unexpected error occurred', 500, 'UNEXPECTED_ERROR', {
          originalError: error instanceof Error ? error.message : String(error),
          errorStack: error instanceof Error ? error.stack : undefined,
        });
      }
    };

    const shouldBypassCircuitBreaker =
      bypassCircuitBreaker ||
      !appConfig.api.circuitBreaker.enabled ||
      this.shouldBypassForAuth(endpoint);

    const requestPromise = shouldBypassCircuitBreaker
      ? executeRequest()
      : this.circuitBreaker.execute(() => executeRequest());

    if (method === 'GET') {
      const cacheKey = this.getCacheKey(endpoint, options);
      this.pendingRequests.set(cacheKey, requestPromise);

      const safetyTtlMs = this.getTimeout(endpoint, method, options.timeout) + 5000;
      const safetyTtlTimer = setTimeout(() => {
        this.pendingRequests.delete(cacheKey);
      }, safetyTtlMs);

      requestPromise
        .finally(() => {
          clearTimeout(safetyTtlTimer);
          this.pendingRequests.delete(cacheKey);
        })
        .catch(() => {});
    }

    if (method !== 'GET') {
      requestPromise
        .finally(() => {
          this.pendingRequests.clear();
        })
        .catch(() => {});
    }

    return requestPromise.catch((error) => {
      if (error instanceof CircuitBreakerError) {
        const cbMetrics = error.metrics;
        throw new ApiError(
          `Service temporarily unavailable - circuit breaker is ${cbMetrics.state}. The service will be retried ${cbMetrics.nextAttemptTime ? `in ${Math.round((cbMetrics.nextAttemptTime - Date.now()) / 1000)}s` : 'soon'}.`,
          503,
          'CIRCUIT_BREAKER_OPEN',
          {
            circuitBreakerState: cbMetrics.state,
            failureCount: cbMetrics.failures,
            rejectedRequests: cbMetrics.rejectedRequests,
            nextAttemptTime: cbMetrics.nextAttemptTime,
          },
        );
      }
      throw error;
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get<T = any>(endpoint: string): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get<T = any>(
    endpoint: string,
    options: Omit<RequestOptions, 'method' | 'body'> & { silent: true },
  ): Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get<T = any>(
    endpoint: string,
    options?: Omit<RequestOptions, 'method' | 'body'> & { silent?: false },
  ): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get<T = any>(
    endpoint: string,
    options?: Omit<RequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.request<T>(endpoint, { ...(options || {}), method: 'GET' }) as Promise<T>;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  post<T = any>(endpoint: string, body?: any): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  post<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    options: Omit<RequestOptions, 'method'> & { silent: true },
  ): Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  post<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body?: any,
    options?: Omit<RequestOptions, 'method'> & { silent?: false },
  ): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  post<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body?: any,
    options?: Omit<RequestOptions, 'method'>,
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...(options || {}),
      method: 'POST',
      body,
    }) as Promise<T>;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  put<T = any>(endpoint: string, body?: any): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  put<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    options: Omit<RequestOptions, 'method'> & { silent: true },
  ): Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  put<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body?: any,
    options?: Omit<RequestOptions, 'method'> & { silent?: false },
  ): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  put<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body?: any,
    options?: Omit<RequestOptions, 'method'>,
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...(options || {}),
      method: 'PUT',
      body,
    }) as Promise<T>;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patch<T = any>(endpoint: string, body?: any): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patch<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    options: Omit<RequestOptions, 'method'> & { silent: true },
  ): Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patch<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body?: any,
    options?: Omit<RequestOptions, 'method'> & { silent?: false },
  ): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patch<T = any>(
    endpoint: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body?: any,
    options?: Omit<RequestOptions, 'method'>,
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...(options || {}),
      method: 'PATCH',
      body,
    }) as Promise<T>;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete<T = any>(endpoint: string): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete<T = any>(
    endpoint: string,
    options: Omit<RequestOptions, 'method' | 'body'> & { silent: true },
  ): Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete<T = any>(
    endpoint: string,
    options?: Omit<RequestOptions, 'method' | 'body'> & { silent?: false },
  ): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete<T = any>(
    endpoint: string,
    options?: Omit<RequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...(options || {}),
      method: 'DELETE',
    }) as Promise<T>;
  }

  uploadFiles<T>(
    endpoint: string,
    formData: FormData,
    options: {
      timeout?: number;
      signal?: AbortSignal;
      priority?: RequestOptions['priority'];
      headers?: Record<string, string>;
    } = {},
  ): Promise<T> {
    return this.sendFiles<T>('POST', endpoint, formData, options);
  }

  putFiles<T>(
    endpoint: string,
    formData: FormData,
    options: {
      timeout?: number;
      signal?: AbortSignal;
      priority?: RequestOptions['priority'];
      headers?: Record<string, string>;
    } = {},
  ): Promise<T> {
    return this.sendFiles<T>('PUT', endpoint, formData, options);
  }

  private async sendFiles<T>(
    method: 'POST' | 'PUT',
    endpoint: string,
    formData: FormData,
    options: {
      timeout?: number;
      signal?: AbortSignal;
      priority?: RequestOptions['priority'];
      headers?: Record<string, string>;
    } = {},
  ): Promise<T> {
    const { timeout: customTimeout, signal: customSignal, priority = 'normal' } = options;
    const timeout = this.getTimeout(endpoint, method, customTimeout);
    const url = `${this.baseUrl}${endpoint}`;

    const tracker = requestMetrics.startRequest(endpoint, method);

    const headers: Record<string, string> = { ...options.headers };

    const abortController = new AbortController();
    const timeoutId = setTimeout(() => {
      abortController.abort(new Error(`Upload timeout after ${timeout}ms`));
    }, timeout);

    if (customSignal) {
      customSignal.addEventListener('abort', () => abortController.abort());
    }

    const executeUpload = async (attemptNumber = 1): Promise<T> => {
      try {
        const response = await fetch(url, {
          method,
          headers,
          body: formData,
          signal: abortController.signal,
        });

        clearTimeout(timeoutId);

        logger.debug(
          `${method} ${endpoint} (FormData)`,
          {
            status: response.status,
            attempt: attemptNumber,
            timeout: `${timeout}ms`,
          },
          'API',
        );

        let data: any;

        const responseText = await response.text();
        try {
          data = JSON.parse(responseText);
        } catch (e) {
          data = { message: responseText };
        }
        if (
          !response.ok &&
          isProblemContentType(response.headers.get('content-type')) &&
          data &&
          typeof data === 'object'
        ) {
          data = fromProblemDetails(data);
        }

        if (!response.ok) {
          tracker.recordError(response.status, data?.error?.code || 'UPLOAD_ERROR');
          throw new ApiError(
            data?.error?.message || data?.message || 'Upload failed',
            response.status,
            data?.error?.code,
            data?.error?.details,
          );
        }

        tracker.recordSuccess(response.status);

        if (data.success && data.data !== undefined) {
          return data.data as T;
        }

        return data as T;
      } catch (error) {
        clearTimeout(timeoutId);

        if (error instanceof DOMException && error.name === 'AbortError') {
          if (customSignal?.aborted) {
            tracker.recordCancellation();
            throw new ApiError('Upload was cancelled', 499, 'UPLOAD_CANCELLED');
          }

          tracker.recordTimeout();

          if (this.shouldRetry(error, attemptNumber, true, priority)) {
            const backoffMs = this.getBackoffDelay(attemptNumber, priority);
            logger.warn(
              'Upload timeout, retrying',
              {
                backoffMs,
                attempt: attemptNumber,
              },
              'API',
            );
            tracker.incrementRetry();
            await this.sleep(backoffMs);
            return executeUpload(attemptNumber + 1);
          }

          throw new ApiError(
            `Upload timeout after ${timeout}ms - please try again or check your connection`,
            408,
            'UPLOAD_TIMEOUT',
            { timeout, attemptNumber },
          );
        }

        if (error instanceof ApiError) {
          if (this.shouldRetry(error, attemptNumber, true, priority)) {
            const backoffMs = this.getBackoffDelay(attemptNumber, priority);
            logger.warn(
              'Upload failed, retrying',
              {
                backoffMs,
                attempt: attemptNumber,
                statusCode: error.statusCode,
              },
              'API',
            );
            tracker.incrementRetry();
            await this.sleep(backoffMs);
            return executeUpload(attemptNumber + 1);
          }
          throw error;
        }

        if (error instanceof TypeError) {
          let errorCode: string;
          let errorMessage: string;

          if (
            String(error.message || '').includes('Failed to fetch') ||
            String(error.message || '').includes('fetch')
          ) {
            errorCode = 'NETWORK_ERROR';
            errorMessage = 'Network error during upload - please check your connection';
          } else if (
            String(error.message || '').includes('aborted') ||
            String(error.message || '').includes('cancelled')
          ) {
            errorCode = 'REQUEST_ABORTED_OR_BLOCKED';
            errorMessage = 'Upload was aborted or blocked';
          } else if (String(error.message || '').includes('timeout')) {
            errorCode = 'TIMEOUT_ERROR';
            errorMessage = 'Upload timed out';
          } else {
            errorCode = 'REQUEST_ABORTED_OR_BLOCKED';
            errorMessage = 'Upload failed - possibly blocked or aborted';
          }

          tracker.recordError(0, errorCode);
          throw new ApiError(errorMessage, 0, errorCode);
        }

        tracker.recordError(500, 'UNEXPECTED_ERROR');
        throw new ApiError(
          'An unexpected error occurred during upload',
          500,
          'UNEXPECTED_ERROR',
          {
            originalError: error instanceof Error ? error.message : String(error),
          },
        );
      }
    };

    return executeUpload();
  }
}

export class ApiError extends Error {
  public readonly timestamp: string;
  public readonly isRetryable: boolean;

  get status(): number {
    return this.statusCode;
  }

  constructor(
    message: string,
    public statusCode: number,
    public code?: string,
    public details?: any,
  ) {
    super(message);
    this.name = 'ApiError';
    this.timestamp = new Date().toISOString();

    this.isRetryable =
      statusCode >= 500 ||
      statusCode === 0 ||
      statusCode === 408 ||
      statusCode === 429 ||
      statusCode === 503;

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, ApiError);
    }
  }

  isUnauthorized() {
    return this.statusCode === 401;
  }

  isForbidden() {
    return this.statusCode === 403;
  }

  isNotFound() {
    return this.statusCode === 404;
  }

  isValidationError() {
    return this.statusCode === 400;
  }

  isTimeout() {
    return this.statusCode === 408 || this.code === 'TIMEOUT_ERROR';
  }

  isNetworkError() {
    return this.statusCode === 0 || this.code === 'NETWORK_ERROR';
  }

  isServerError() {
    return this.statusCode >= 500 && this.statusCode < 600;
  }

  isClientError() {
    return this.statusCode >= 400 && this.statusCode < 500;
  }

  isRateLimitError() {
    return this.statusCode === 429;
  }

  isCircuitBreakerError() {
    return this.code === 'CIRCUIT_BREAKER_OPEN';
  }

  getUserMessage(): string {
    if (this.isTimeout()) {
      return 'The request took too long to complete. Please try again.';
    }
    if (this.isNetworkError()) {
      return 'Unable to connect to the server. Please check your internet connection.';
    }
    if (this.isServerError()) {
      return 'A server error occurred. Our team has been notified. Please try again later.';
    }
    if (this.isRateLimitError()) {
      return 'Too many requests. Please wait a moment and try again.';
    }
    if (this.isCircuitBreakerError()) {
      return 'The service is temporarily unavailable. Please try again in a few moments.';
    }
    if (this.isUnauthorized()) {
      return 'Your session has expired. Please log in again.';
    }
    if (this.isForbidden()) {
      return "You don't have permission to perform this action.";
    }
    if (this.isNotFound()) {
      return 'The requested resource was not found.';
    }
    if (this.isValidationError()) {
      return this.message || 'The submitted data is invalid. Please check your input.';
    }
    return this.message || 'An unexpected error occurred. Please try again.';
  }

  getDiagnostics(): Record<string, any> {
    return {
      message: this.message,
      statusCode: this.statusCode,
      code: this.code,
      details: this.details,
      timestamp: this.timestamp,
      isRetryable: this.isRetryable,
      userMessage: this.getUserMessage(),
    };
  }

  toJSON(): Record<string, any> {
    return {
      name: this.name,
      message: this.message,
      statusCode: this.statusCode,
      code: this.code,
      details: this.details,
      timestamp: this.timestamp,
      isRetryable: this.isRetryable,
      stack: this.stack,
    };
  }

  override toString(): string {
    return `${this.name} [${this.statusCode}${this.code ? ` - ${this.code}` : ''}]: ${this.message}`;
  }
}

export const apiClient = new ApiClient();

export const circuitBreaker = apiClient['circuitBreaker'];

export function createAbortSignal(timeoutMs?: number): {
  controller: AbortController;
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timeoutId: NodeJS.Timeout | null = null;

  if (timeoutMs) {
    timeoutId = setTimeout(() => {
      controller.abort(new Error(`Operation timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  }

  return {
    controller,
    signal: controller.signal,
    cleanup: () => {
      if (timeoutId) clearTimeout(timeoutId);
    },
  };
}

export { requestMetrics } from './request-metrics';
export {
  CircuitBreaker,
  CircuitBreakerError,
  CircuitBreakerState,
} from './circuit-breaker';
export {
  traceManager,
  generateTraceId,
  generateRequestId,
  getTraceHeaders,
  traced,
} from './distributed-tracing';
export { idempotencyManager, IdempotencyBestPractices } from './idempotency';
export { rateLimitManager } from './rate-limit';
export { healthCheckManager, ServiceStatus } from './health-check';
export { envValidator } from '../config/env-validator';
export type { IdempotencyOptions } from './idempotency';
export type { TraceContext, Span } from './distributed-tracing';
export type { ServiceHealth, HealthCheckResult } from './health-check';
export type { ValidationResult, EnvironmentConfig } from '../config/env-validator';
