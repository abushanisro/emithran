import { createSecureLogger } from './secure-logger';
import { isDevelopment } from '../config';

export class ComponentLogger {
  private secureLogger: ReturnType<typeof createSecureLogger>;

  constructor(context: string) {
    this.secureLogger = createSecureLogger(context);
  }

  debug(message: string, data?: Record<string, any>): void {
    this.secureLogger.debug(message, data);
  }

  info(message: string, data?: Record<string, any>): void {
    this.secureLogger.info(message, data);
  }

  warn(message: string, data?: Record<string, any>): void {
    this.secureLogger.warn(message, data);
  }

  error(message: string, error?: Error | Record<string, any>): void {
    this.secureLogger.error(message, error);
  }

  async trackOperation<T>(
    operationName: string,
    operation: () => Promise<T>,
    metadata?: Record<string, any>,
  ): Promise<T> {
    const startTime = performance.now();

    if (isDevelopment) {
      this.debug(`Starting ${operationName}`, metadata);
    }

    try {
      const result = await operation();
      const duration = performance.now() - startTime;

      this.info(`${operationName} completed`, {
        duration: `${duration.toFixed(2)}ms`,
        success: true,
        ...metadata,
      });

      return result;
    } catch (error) {
      const duration = performance.now() - startTime;

      this.error(`${operationName} failed`, {
        duration: `${duration.toFixed(2)}ms`,
        error: error instanceof Error ? error.message : 'Unknown error',
        ...metadata,
      });

      throw error;
    }
  }

  logDataLoad(
    operation: string,
    data: any,
    options?: {
      skipEmpty?: boolean;
      includeSize?: boolean;
    },
  ): void {
    const { skipEmpty = true, includeSize = true } = options || {};

    if (skipEmpty && (!data || (Array.isArray(data) && data.length === 0))) {
      return;
    }

    const logData: Record<string, any> = {
      operation,
      hasData: !!data,
    };

    if (includeSize && Array.isArray(data)) {
      logData.itemCount = data.length;
    } else if (includeSize && data && typeof data === 'object') {
      logData.dataSize = Object.keys(data).length;
    }

    this.debug(`Data loaded: ${operation}`, logData);
  }

  logLifecycle(event: 'mount' | 'unmount' | 'update', data?: Record<string, any>): void {
    if (isDevelopment) {
      this.debug(`Component ${event}`, data);
    }
  }
}

export class ApiLogger extends ComponentLogger {
  constructor(service: string) {
    super(`API:${service}`);
  }

  logRequestStart(
    method: string,
    endpoint: string,
    metadata?: Record<string, any>,
  ): void {
    if (isDevelopment) {
      this.debug(`${method} ${endpoint}`, metadata);
    }
  }

  logResponse(
    method: string,
    endpoint: string,
    responseData: any,
    duration?: number,
  ): void {
    if (isDevelopment) {
      const logData: Record<string, any> = {
        method,
        endpoint,
        hasData: !!responseData,
      };

      if (duration) {
        logData.duration = `${duration.toFixed(2)}ms`;
      }

      if (Array.isArray(responseData)) {
        logData.itemCount = responseData.length;
      }

      this.debug('API Response', logData);
    }
  }

  logApiRequest(method: string, endpoint: string, metadata?: Record<string, any>): void {
    const requestData = {
      method,
      endpoint,
      timestamp: new Date().toISOString(),
      ...metadata,
    };

    this.info(`API Request: ${method} ${endpoint}`, requestData);
  }

  logApiResponse(
    method: string,
    endpoint: string,
    response: any,
    metadata?: Record<string, any>,
  ): void {
    const responseData = {
      method,
      endpoint,
      status: response?.status,
      timestamp: new Date().toISOString(),
      ...metadata,
    };

    this.info(`API Response: ${method} ${endpoint}`, responseData);
  }

  logApiError(
    method: string,
    endpoint: string,
    error: any,
    metadata?: Record<string, any>,
  ): void {
    const errorData = {
      method,
      endpoint,
      status: error?.response?.status,
      statusText: error?.response?.statusText,
      ...metadata,
    };

    this.error('API Error', errorData);
  }
}

export function createApiLogger(serviceName: string): ApiLogger {
  return new ApiLogger(serviceName);
}
