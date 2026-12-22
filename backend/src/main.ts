import * as dotenv from 'dotenv';
import * as path from 'node:path';
import { apiDocsEnabled, dotenvOverride } from './common/runtime-flags';

dotenv.config({
  path: path.resolve(__dirname, '..', '..', '.env'),
  override: dotenvOverride(process.env),
});

import { startTelemetry, flushOnTermination } from './telemetry/start';
const telemetry = startTelemetry();
if (telemetry) flushOnTermination(telemetry);

import { NestFactory } from '@nestjs/core';
import { type LogLevel } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { createOpenApiDocument } from './common/http/openapi';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { CustomValidationPipe } from './common/pipes/validation.pipe';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { RequestCacheInterceptor } from './common/interceptors/request-cache.interceptor';
import { RequestAuthInterceptor } from './common/interceptors/request-auth.interceptor';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { Logger } from './common/logger/logger.service';
import { DatabaseService } from './common/database/database.service';
import { isAllowedCorsOrigin } from './common/cors-origins';
import { configureApiPrefix } from './common/http/api-prefix';
import { CorrelatedConsoleLogger } from './telemetry/correlated-console-logger';
import { FileErrorConsoleLogger } from './common/logger/file-error-console-logger';
import { startErrorLogCleanup } from './common/logger/error-log-file';
import { httpMetricsMiddleware } from './telemetry/http-metrics.middleware';
import { configureBodyParsers } from './common/http/body-limits';
import { applyServerLimits } from './common/http/server-limits';
import { RESOURCE_LIMITS } from './common/resource-limits';
import { trustProxySetting } from './common/client-ip';

async function bootstrap() {
  startErrorLogCleanup();
  const logLevels: LogLevel[] =
    process.env.LOG_LEVEL === 'debug'
      ? ['log', 'warn', 'error', 'debug']
      : ['log', 'warn', 'error'];
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
    logger: telemetry
      ? new CorrelatedConsoleLogger({ logLevels })
      : new FileErrorConsoleLogger({ logLevels }),
  });

  const configService = app.get(ConfigService);
  const logger = app.get(Logger);

  app.enableShutdownHooks();

  if (telemetry) app.use(httpMetricsMiddleware);

  configureApiPrefix(app);

  configureBodyParsers(app);

  applyServerLimits(app.getHttpServer(), RESOURCE_LIMITS.http);
  app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
        },
      },
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true,
      },
      frameguard: {
        action: 'deny',
      },
      noSniff: true,
      xssFilter: true,
      referrerPolicy: {
        policy: 'strict-origin-when-cross-origin',
      },
    }),
  );

  app.enableCors({
    origin: (
      requestOrigin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      callback(
        null,
        isAllowedCorsOrigin(requestOrigin, {
          nodeEnv: process.env.NODE_ENV,
          corsOrigin: configService.get<string>('CORS_ORIGIN'),
        }),
      );
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-ID',
      'X-Correlation-ID',
      'x-correlation-id',
      'X-Client-Version',
      'x-client-version',
      'X-Client-Platform',
      'x-client-platform',
      'traceparent',
      'tracestate',
      'x-session-id',
      'x-user-id',
      'Idempotency-Key',
      'idempotency-key',
      ...(app.get(DatabaseService).isDevAuthBypassEnabled()
        ? [
            'x-auth-bypass',
            'x-mock-user',
            'x-dev-mode',
            'x-mock-user-id',
            'x-mock-user-email',
          ]
        : []),
    ],
    exposedHeaders: ['X-Request-ID', 'X-Correlation-ID'],
    maxAge: 3600,
  });

  app.useGlobalPipes(
    new CustomValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(
    new LoggingInterceptor(logger),
    new TransformInterceptor(),
    new RequestCacheInterceptor(),
    new RequestAuthInterceptor(),
  );

  const docs = apiDocsEnabled(process.env);
  if (docs) {
    const document = createOpenApiDocument(app);
    SwaggerModule.setup('docs', app, document);
  }

  const configuredPort = process.env.BACKEND_PORT ?? process.env.PORT;
  const port = configuredPort
    ? parseInt(configuredPort, 10)
    : configService.get<number>('PORT', 4000);
  await app.listen(port, '0.0.0.0');

  const baseUrl = `http://0.0.0.0:${port}`;

  logger.log(
    `Environment: ${configService.get<string>('APP_ENV', 'local')} | ${backends((name) => configService.get<string>(name))}`,
    'Bootstrap',
  );
  logger.log(`API Gateway running on: ${baseUrl}`, 'Bootstrap');
  if (docs) logger.log(`API Documentation: ${baseUrl}/docs`, 'Bootstrap');
}

function backends(setting: (name: string) => string | undefined): string {
  const host = (url: string | undefined) => {
    try {
      return url ? new URL(url).host : '(not set)';
    } catch {
      return '(invalid URL)';
    }
  };
  const s3Endpoint = setting('S3_ENDPOINT');
  return `Data: PostgREST ${host(setting('POSTGREST_URL'))} | Files: S3 ${s3Endpoint ? host(s3Endpoint) : 'AWS'} | Login: Auth0 ${setting('AUTH0_DOMAIN') ?? '(not set)'}`;
}

bootstrap();
