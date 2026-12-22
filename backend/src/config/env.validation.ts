import { DEFAULT_CAD_ENGINE_URL } from '../common/engine-urls';
import { trustProxySetting } from '../common/client-ip';
import { plainToClass } from 'class-transformer';
import {
  IsString,
  IsNumber,
  IsInt,
  IsOptional,
  validateSync,
  IsEnum,
  MinLength,
  IsIn,
  Min,
  Max,
  Matches,
} from 'class-validator';

enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

class EnvironmentVariables {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @IsString()
  @IsOptional()
  @IsIn(['local', 'stage', 'prd'])
  APP_ENV: string = 'local';

  @IsString()
  @IsOptional()
  @IsIn(['true', 'false'])
  TRUST_CLOUDFLARE_HEADERS: string = 'false';

  @IsString()
  @IsOptional()
  @MinLength(32)
  BFF_FORWARD_SECRET?: string;

  @IsString()
  @IsOptional()
  TRUST_PROXY: string = '0';

  @IsNumber()
  @IsOptional()
  PORT: number = 4000;

  @IsString()
  POSTGREST_URL!: string;

  @IsString()
  @MinLength(32)
  DB_JWT_SECRET!: string;

  @IsString()
  S3_BUCKET!: string;

  @IsString()
  S3_REGION!: string;

  @IsString()
  S3_ACCESS_KEY_ID!: string;

  @IsString()
  S3_SECRET_ACCESS_KEY!: string;

  @IsString()
  @IsOptional()
  S3_ENDPOINT?: string;

  @IsString()
  @IsOptional()
  S3_FORCE_PATH_STYLE?: string;

  @IsString()
  AUTH0_DOMAIN!: string;

  @IsString()
  AUTH0_AUDIENCE!: string;

  @IsOptional()
  @IsString()
  AUTH0_CLIENT_ID?: string;

  @IsString()
  AUTH0_CLAIM_NAMESPACE!: string;

  @Matches(/^[A-Za-z0-9-]+(,[A-Za-z0-9-]+)*$/, {
    message: 'AUTH0_TRUSTED_CONNECTIONS must be comma-separated Auth0 connection names',
  })
  AUTH0_TRUSTED_CONNECTIONS!: string;

  @IsInt()
  @IsOptional()
  @Min(0)
  @Max(60)
  AUTH_DECISION_CACHE_SECONDS: number = 10;

  @IsString()
  @IsOptional()
  CORS_ORIGIN: string = 'http://localhost:3000';

  @IsNumber()
  @IsOptional()
  THROTTLE_TTL: number = 60000;

  @IsNumber()
  @IsOptional()
  THROTTLE_LIMIT: number = 100;

  @IsNumber()
  @IsOptional()
  @Min(1)
  ORG_THROTTLE_LIMIT: number = 3000;

  @IsNumber()
  @IsOptional()
  @Min(1000)
  ORG_THROTTLE_TTL: number = 60000;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(100000)
  RFQ_EMAILS_PER_ORG_PER_DAY: number = 200;

  @IsNumber()
  @IsOptional()
  AI_LIMIT_PER_MINUTE: number = 20;

  @IsString()
  @IsOptional()
  DISABLED_MODULES?: string;

  @IsString()
  @IsOptional()
  PROCESS_GROUPS?: string;

  @IsInt()
  @IsOptional()
  @Min(1)
  AUTH_REFUSED_LIMIT_PER_MINUTE?: number;

  @IsString()
  @IsOptional()
  @IsIn(['true', 'false'])
  AI_DISABLED: string = 'false';

  @IsString()
  @IsOptional()
  @IsIn(['true', 'false'])
  AI_SEND_FILES: string = 'true';

  @IsNumber()
  @IsOptional()
  @Min(0)
  AI_USER_DAILY_TOKENS: number = 2_000_000;

  @IsNumber()
  @IsOptional()
  @Min(0)
  AI_ORG_DAILY_TOKENS: number = 20_000_000;

  @IsNumber()
  @IsOptional()
  @Min(0)
  AI_GLOBAL_DAILY_TOKENS: number = 50_000_000;

  @IsNumber()
  @IsOptional()
  @Min(1)
  AI_MAX_CONCURRENT_PER_USER: number = 2;

  @IsString()
  @IsOptional()
  ANTHROPIC_ADMIN_API_KEY?: string;

  @IsNumber()
  @IsOptional()
  @Min(0)
  ANTHROPIC_MONTHLY_SPEND_LIMIT_USD?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  AI_MONTHLY_BUDGET_USD?: number;

  @IsString()
  @IsOptional()
  @IsIn(['error', 'warn', 'info', 'debug', 'verbose'])
  LOG_LEVEL: string = 'info';

  @IsString()
  @IsOptional()
  CAD_ENGINE_URL: string = DEFAULT_CAD_ENGINE_URL;

  @IsString()
  @IsOptional()
  CAD_ENGINE_API_KEY: string = '';

  @IsString()
  @IsOptional()
  @IsIn(['on', 'off'])
  CAD_UPLOAD_RUNNER: string = 'on';

  @IsString()
  @IsOptional()
  @IsIn(['on', 'off'])
  MODEL_PREVIEW_RUNNER: string = 'on';

  @IsInt()
  @Min(1)
  @Max(4)
  @IsOptional()
  MODEL_PREVIEW_CONCURRENCY: number = 1;

  @IsString()
  @IsOptional()
  @IsIn(['on', 'off'])
  MATERIAL_PRICE_RUNNER: string = 'on';

  @IsString()
  @IsOptional()
  BLS_API_KEY?: string;

  @IsNumber()
  @IsOptional()
  @Min(1)
  @Max(500)
  MAX_UPLOAD_MB: number = 50;

  @IsNumber()
  @IsOptional()
  @Min(0.1)
  @Max(1000)
  FX_RATE_MAX_CHANGE_PERCENT: number = 10;

  @IsString()
  @IsOptional()
  @IsIn(['true', 'false'])
  ALLOW_DEV_AUTH_BYPASS: string = 'false';

  @IsString()
  @IsOptional()
  @IsIn(['true', 'false'])
  SESSION_IDLE_TIMEOUT_ENABLED: string = 'true';

  @IsString()
  @IsOptional()
  ADMIN_FALLBACK_EMAIL: string = '';

  @IsString()
  @IsOptional()
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;

  @IsString()
  @IsOptional()
  OTEL_SERVICE_NAME?: string;

  @IsString()
  @IsOptional()
  OTEL_TRACES_SAMPLER_ARG?: string;
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToClass(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(`Configuration validation error: ${errors.toString()}`);
  }

  trustProxySetting(validatedConfig.TRUST_PROXY);

  if (validatedConfig.NODE_ENV === Environment.Production) {
    if (!validatedConfig.BFF_FORWARD_SECRET) {
      throw new Error(
        'CONFIGURATION ERROR: BFF_FORWARD_SECRET must be set in production (at least 32 characters, the same value as the ' +
          "frontend's), so the API can trust the client address the BFF forwards.",
      );
    }

    if (validatedConfig.APP_ENV === 'local') {
      throw new Error(
        'CONFIGURATION ERROR: APP_ENV must be set to "stage" or "prd" when NODE_ENV=production, so the deployment ' +
          'knows which environment it is (and the e2e suites can refuse to run against prd).',
      );
    }

    if (config.CORS_ORIGIN === 'http://localhost:3000' || config.CORS_ORIGIN === '*') {
      throw new Error(
        'SECURITY ERROR: CORS_ORIGIN must be set to your production domain, not localhost or *',
      );
    }

    if (validatedConfig.ALLOW_DEV_AUTH_BYPASS === 'true') {
      throw new Error(
        'SECURITY ERROR: ALLOW_DEV_AUTH_BYPASS must not be true in production — it turns a missing or ' +
          'invalid token into a signed-in admin. Remove it from the production environment configuration.',
      );
    }

    if (validatedConfig.ADMIN_FALLBACK_EMAIL) {
      throw new Error(
        'SECURITY ERROR: ADMIN_FALLBACK_EMAIL must not be set in production — it is a ' +
          'development-only auth bypass. Remove it from the production environment configuration.',
      );
    }
  }

  return validatedConfig;
}
