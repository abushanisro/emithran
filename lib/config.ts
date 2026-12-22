import { envValidator } from './config/env-validator';
import { settingWithDevDefault } from './utils/required-setting';

if (typeof window !== 'undefined') {
  envValidator.validate();
  if (process.env.NODE_ENV === 'development') {
    envValidator.logResults().catch(() => {
      // Environment validation logging failed
    });
  }
}

export const config = {
  api: {
    get baseUrl(): string {
      return typeof window === 'undefined'
        ? settingWithDevDefault(
            process.env.API_URL,
            'API_URL',
            'http://localhost:4000/api/v1',
          )
        : settingWithDevDefault(
            process.env.NEXT_PUBLIC_API_URL,
            'NEXT_PUBLIC_API_URL',
            'http://localhost:4000/api/v1',
          );
    },

    timeout: process.env.NODE_ENV === 'development' ? 15000 : 30000,

    adaptiveTimeouts: {
      enabled: true,
      minTimeout: 5000,
      maxTimeout: 60000,
      useHistoricalData: true,
    },

    endpointTimeouts: {
      '/mhr/picker': 45000,
      '/processes/calculator-mappings': 45000,
    } as Record<string, number>,

    retryAttempts: process.env.NODE_ENV === 'development' ? 1 : 3,
    retryDelay: process.env.NODE_ENV === 'development' ? 500 : 1000,
    maxRetryDelay: 10000,
    retryTimeoutErrors: false,

    circuitBreaker: {
      enabled: true,
      failureThreshold: process.env.NODE_ENV === 'development' ? 10 : 5,
      successThreshold: 2,
      timeout: process.env.NODE_ENV === 'development' ? 10000 : 30000,
      rollingWindowSize: process.env.NODE_ENV === 'development' ? 20 : 10,
    },

    tracing: {
      enabled: true,
      exportToConsole: process.env.NODE_ENV === 'development',
      exportEndpoint: process.env.NEXT_PUBLIC_TRACING_ENDPOINT,
      sampleRate: 1.0,
    },

    idempotency: {
      enabled: true,
      defaultTTL: 24 * 60 * 60 * 1000,
      autoGenerate: true,
      persistToStorage: false,
    },

    rateLimit: {
      enabled: true,
      respectRetryAfter: true,
      clientSideThrottling: true,

      globalLimit: {
        capacity: 1000,
        refillRate: 100,
      },

      endpointLimit: {
        capacity: 100,
        refillRate: 10,
      },
    },
  },

  cadEngine: {
    get baseUrl(): string {
      return settingWithDevDefault(
        process.env.NEXT_PUBLIC_CAD_ENGINE_URL,
        'NEXT_PUBLIC_CAD_ENGINE_URL',
        'http://localhost:5055',
      );
    },
    maxFileSize: 50 * 1024 * 1024,
    supportedFormats: ['.step', '.stp', '.iges', '.igs'],
    rateLimit: {
      requests: 10,
      window: 60 * 1000,
    },
  },

  auth: {
    tokenKey: 'accessToken',
    refreshTokenKey: 'refreshToken',
    tokenRefreshThreshold: 5 * 60 * 1000,
  },

  features: {
    enableAnalytics: process.env.NEXT_PUBLIC_ENABLE_ANALYTICS === 'true',
    enableDebugMode: process.env.NODE_ENV === 'development',
  },

  logging: {
    level:
      process.env.NODE_ENV === 'production'
        ? 'INFO'
        : process.env.NODE_ENV === 'test'
          ? 'NONE'
          : 'DEBUG',

    enableApiLogging: process.env.NODE_ENV === 'development',

    skipEndpoints: ['/health', '/status', '/tracking'],

    trackPerformance: true,

    external: {
      enabled: process.env.NODE_ENV === 'production',
      endpoint: process.env.NEXT_PUBLIC_LOGGING_ENDPOINT,
      apiKey: process.env.NEXT_PUBLIC_LOGGING_API_KEY,
    },
  },

  reactQuery: {
    defaultStaleTime: 5 * 60 * 1000,
    defaultCacheTime: 10 * 60 * 1000,
    retryCount: 3,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  },

  app: {
    name: 'mithran',
    version: process.env.NEXT_PUBLIC_APP_VERSION || '0.1.0',
    environment: process.env.NODE_ENV || 'development',
  },
};

export const isProduction = config.app.environment === 'production';
export const isDevelopment = config.app.environment === 'development';
