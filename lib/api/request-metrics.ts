export interface RequestMetric {
  endpoint: string;
  method: string;
  startTime: number;
  endTime: number;
  duration: number;
  status: 'success' | 'error' | 'timeout' | 'cancelled';
  statusCode?: number;
  errorType?: string;
  retryCount: number;
  fromCache: boolean;
}

export interface EndpointMetrics {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  timeoutCount: number;
  cancelledCount: number;
  averageResponseTime: number;
  p50ResponseTime: number;
  p95ResponseTime: number;
  p99ResponseTime: number;
  failureRate: number;
  lastRequestTime: number;
  responseTimes: number[];
}

export interface GlobalMetrics {
  totalRequests: number;
  totalErrors: number;
  totalTimeouts: number;
  totalCancellations: number;
  averageResponseTime: number;
  failureRate: number;
  endpointMetrics: Map<string, EndpointMetrics>;
}

export class RequestMetricsCollector {
  private metrics: RequestMetric[] = [];
  private maxMetricsSize: number = 1000;
  private endpointMetrics = new Map<string, EndpointMetrics>();
  private listeners: Array<(metric: RequestMetric) => void> = [];

  record(metric: RequestMetric): void {
    this.metrics.push(metric);

    if (this.metrics.length > this.maxMetricsSize) {
      this.metrics.shift();
    }

    this.updateEndpointMetrics(metric);

    this.notifyListeners(metric);
  }

  startRequest(endpoint: string, method: string): RequestTracker {
    return new RequestTracker(endpoint, method, this);
  }

  private updateEndpointMetrics(metric: RequestMetric): void {
    const key = `${metric.method}:${metric.endpoint}`;
    let endpointMetric = this.endpointMetrics.get(key);

    if (!endpointMetric) {
      endpointMetric = {
        totalRequests: 0,
        successCount: 0,
        errorCount: 0,
        timeoutCount: 0,
        cancelledCount: 0,
        averageResponseTime: 0,
        p50ResponseTime: 0,
        p95ResponseTime: 0,
        p99ResponseTime: 0,
        failureRate: 0,
        lastRequestTime: Date.now(),
        responseTimes: [],
      };
      this.endpointMetrics.set(key, endpointMetric);
    }

    endpointMetric.totalRequests++;
    endpointMetric.lastRequestTime = metric.endTime;
    endpointMetric.responseTimes.push(metric.duration);

    if (endpointMetric.responseTimes.length > 100) {
      endpointMetric.responseTimes.shift();
    }

    switch (metric.status) {
      case 'success':
        endpointMetric.successCount++;
        break;
      case 'error':
        endpointMetric.errorCount++;
        break;
      case 'timeout':
        endpointMetric.timeoutCount++;
        endpointMetric.errorCount++;
        break;
      case 'cancelled':
        endpointMetric.cancelledCount++;
        break;
    }

    const sortedTimes = [...endpointMetric.responseTimes].sort((a, b) => a - b);
    endpointMetric.averageResponseTime =
      endpointMetric.responseTimes.reduce((a, b) => a + b, 0) /
      endpointMetric.responseTimes.length;
    endpointMetric.p50ResponseTime = this.getPercentile(sortedTimes, 0.5);
    endpointMetric.p95ResponseTime = this.getPercentile(sortedTimes, 0.95);
    endpointMetric.p99ResponseTime = this.getPercentile(sortedTimes, 0.99);
    endpointMetric.failureRate = endpointMetric.errorCount / endpointMetric.totalRequests;
  }

  private getPercentile(sortedArray: number[], percentile: number): number {
    if (sortedArray.length === 0) return 0;
    const index = Math.ceil(sortedArray.length * percentile) - 1;
    return sortedArray[index] ?? 0;
  }

  getEndpointMetrics(endpoint: string, method: string): EndpointMetrics | undefined {
    const key = `${method}:${endpoint}`;
    return this.endpointMetrics.get(key);
  }

  getGlobalMetrics(): GlobalMetrics {
    const totalRequests = this.metrics.length;
    const totalErrors = this.metrics.filter(
      (m) => m.status === 'error' || m.status === 'timeout',
    ).length;
    const totalTimeouts = this.metrics.filter((m) => m.status === 'timeout').length;
    const totalCancellations = this.metrics.filter(
      (m) => m.status === 'cancelled',
    ).length;
    const averageResponseTime =
      this.metrics.reduce((sum, m) => sum + m.duration, 0) / (totalRequests || 1);

    return {
      totalRequests,
      totalErrors,
      totalTimeouts,
      totalCancellations,
      averageResponseTime,
      failureRate: totalErrors / (totalRequests || 1),
      endpointMetrics: new Map(this.endpointMetrics),
    };
  }

  getRecentMetrics(count: number = 50): RequestMetric[] {
    return this.metrics.slice(-count);
  }

  getMetricsByStatus(
    status: RequestMetric['status'],
    count: number = 50,
  ): RequestMetric[] {
    return this.metrics.filter((m) => m.status === status).slice(-count);
  }

  isEndpointUnhealthy(endpoint: string, method: string): boolean {
    const metrics = this.getEndpointMetrics(endpoint, method);
    if (!metrics || metrics.totalRequests < 5) return false;

    const timeoutRate = metrics.timeoutCount / metrics.totalRequests;
    return metrics.failureRate > 0.5 || timeoutRate > 0.3;
  }

  getRecommendedTimeout(
    endpoint: string,
    method: string,
    defaultTimeout: number,
  ): number {
    const metrics = this.getEndpointMetrics(endpoint, method);
    if (!metrics || metrics.totalRequests < 10) return defaultTimeout;

    const recommendedTimeout = Math.min(
      metrics.p95ResponseTime * 1.5,
      defaultTimeout * 2,
    );
    return Math.max(recommendedTimeout, defaultTimeout);
  }

  addListener(listener: (metric: RequestMetric) => void): () => void {
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index > -1) {
        this.listeners.splice(index, 1);
      }
    };
  }

  private notifyListeners(metric: RequestMetric): void {
    this.listeners.forEach((listener) => {
      try {
        listener(metric);
      } catch (error) {
        // Ignore listener errors - silently handled
      }
    });
  }

  clear(): void {
    this.metrics = [];
    this.endpointMetrics.clear();
  }

  exportMetrics(): {
    metrics: RequestMetric[];
    globalMetrics: GlobalMetrics;
    timestamp: string;
  } {
    return {
      metrics: this.metrics,
      globalMetrics: this.getGlobalMetrics(),
      timestamp: new Date().toISOString(),
    };
  }
}

export class RequestTracker {
  private startTime: number;
  private retryCount: number = 0;
  private fromCache: boolean = false;

  constructor(
    private endpoint: string,
    private method: string,
    private collector: RequestMetricsCollector,
  ) {
    this.startTime = Date.now();
  }

  recordSuccess(statusCode: number): void {
    this.collector.record({
      endpoint: this.endpoint,
      method: this.method,
      startTime: this.startTime,
      endTime: Date.now(),
      duration: Date.now() - this.startTime,
      status: 'success',
      statusCode,
      retryCount: this.retryCount,
      fromCache: this.fromCache,
    });
  }

  recordError(statusCode: number, errorType: string): void {
    this.collector.record({
      endpoint: this.endpoint,
      method: this.method,
      startTime: this.startTime,
      endTime: Date.now(),
      duration: Date.now() - this.startTime,
      status: 'error',
      statusCode,
      errorType,
      retryCount: this.retryCount,
      fromCache: this.fromCache,
    });
  }

  recordTimeout(): void {
    this.collector.record({
      endpoint: this.endpoint,
      method: this.method,
      startTime: this.startTime,
      endTime: Date.now(),
      duration: Date.now() - this.startTime,
      status: 'timeout',
      statusCode: 408,
      errorType: 'TimeoutError',
      retryCount: this.retryCount,
      fromCache: this.fromCache,
    });
  }

  recordCancellation(): void {
    this.collector.record({
      endpoint: this.endpoint,
      method: this.method,
      startTime: this.startTime,
      endTime: Date.now(),
      duration: Date.now() - this.startTime,
      status: 'cancelled',
      statusCode: 499,
      errorType: 'AbortError',
      retryCount: this.retryCount,
      fromCache: this.fromCache,
    });
  }

  incrementRetry(): void {
    this.retryCount++;
  }

  setFromCache(fromCache: boolean): void {
    this.fromCache = fromCache;
  }
}

export const requestMetrics = new RequestMetricsCollector();
