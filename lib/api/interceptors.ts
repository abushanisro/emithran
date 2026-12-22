import { createSecureLogger } from '../utils/secure-logger';
import { correlationManager, generateCorrelationContext } from '../utils/tracing';

export interface RequestConfig {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
}

const secureLogger = createSecureLogger('API');

const requestLoggerInterceptor = (config: RequestConfig): RequestConfig => {
  const isHealthCheck = config.url.includes('/health');
  const isFrequentPolling =
    config.url.includes('/status') || config.url.includes('/tracking');

  if (!isHealthCheck && !isFrequentPolling) {
    secureLogger.logRequest(config.method, config.url, {
      headers: config.headers,
      body: config.body,
    });
  }
  return config;
};

const responseLoggerInterceptor = (response: any): any => {
  const isHealthCheck = response?.config?.url?.includes('/health');

  if (!isHealthCheck) {
    secureLogger.logResponse(response?.status || 0, response?.config?.url || '', {
      data: response?.data,
    });
  }
  return response;
};

export const correlationIdInterceptor = (config: RequestConfig): RequestConfig => {
  let context = correlationManager.get();
  if (!context) {
    context = generateCorrelationContext();
  }

  const { 'x-correlation-id': correlationId, 'x-session-id': sessionId } =
    correlationManager.getHeaders();
  if (correlationId) config.headers['x-correlation-id'] = correlationId;
  if (sessionId) config.headers['x-session-id'] = sessionId;

  return config;
};

const customHeadersInterceptor = (config: RequestConfig): RequestConfig => {
  config.headers['X-Client-Version'] = process.env.NEXT_PUBLIC_APP_VERSION || '0.1.0';
  config.headers['X-Client-Platform'] = 'web';

  return config;
};

export const setupInterceptors = (apiClient: any) => {
  apiClient.addRequestInterceptor(requestLoggerInterceptor);
  apiClient.addRequestInterceptor(correlationIdInterceptor);
  apiClient.addRequestInterceptor(customHeadersInterceptor);
  apiClient.addResponseInterceptor(responseLoggerInterceptor);
};
