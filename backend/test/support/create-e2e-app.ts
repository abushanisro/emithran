import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

export async function createE2eModule(): Promise<TestingModule> {
  const { AppModule } = await import('../../src/app.module');
  return Test.createTestingModule({ imports: [AppModule] }).compile();
}

export async function createE2eApp(): Promise<INestApplication> {
  const { configureApiPrefix } = await import('../../src/common/http/api-prefix');
  const { GlobalExceptionFilter } =
    await import('../../src/common/filters/global-exception.filter');
  const { CustomValidationPipe } = await import('../../src/common/pipes/validation.pipe');
  const { TransformInterceptor } =
    await import('../../src/common/interceptors/transform.interceptor');
  const { RequestAuthInterceptor } =
    await import('../../src/common/interceptors/request-auth.interceptor');
  const app = (await createE2eModule()).createNestApplication();
  configureApiPrefix(app);
  app.useGlobalPipes(
    new CustomValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new TransformInterceptor(), new RequestAuthInterceptor());
  await app.init();
  return app;
}
