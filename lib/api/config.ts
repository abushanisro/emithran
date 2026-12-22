import { BFF_PATH } from './bff';

export interface ApiEndpoints {
  base: string;
  gateway: string;
  health: string;
  api: {
    v1: string;
  };
  cad: string;
}

export interface ApiConfig {
  endpoints: ApiEndpoints;
  timeouts: {
    default: number;
    upload: number;
    health: number;
  };
  retry: {
    attempts: number;
    delay: number;
    backoff: number;
  };
  environment: 'development' | 'production';
}

function createApiConfig(): ApiConfig {
  const baseUrl = process.env.NEXT_PUBLIC_API_GATEWAY_URL || 'http://localhost:4000';
  const apiUrl =
    typeof window !== 'undefined'
      ? BFF_PATH
      : (process.env.API_URL ??
        (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1'));
  const cadUrl = process.env.NEXT_PUBLIC_CAD_ENGINE_URL || 'http://localhost:5055';

  return {
    endpoints: {
      base: baseUrl,
      gateway: baseUrl,
      health: `${baseUrl}/health`,
      api: {
        v1: apiUrl,
      },
      cad: cadUrl,
    },
    timeouts: {
      default: 10000,
      upload: 60000,
      health: 5000,
    },
    retry: {
      attempts: 3,
      delay: 1000,
      backoff: 2,
    },
    environment: (process.env.NODE_ENV as 'development' | 'production') || 'development',
  };
}

export const apiConfig = createApiConfig();
