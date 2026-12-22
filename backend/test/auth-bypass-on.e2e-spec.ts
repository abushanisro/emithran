process.env.ALLOW_DEV_AUTH_BYPASS = 'true';

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './support/create-e2e-app';

jest.setTimeout(180_000);

describe('[e2e] dev auth bypass ON (explicit opt-in)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createE2eApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves a request with no token as the configured bypass account', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/v1/electronic-coverage-reports',
    );
    expect(res.status).toBe(200);
  });

  it('rejects a forged token even with the bypass on: the bypass only covers a request with no token', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/electronic-coverage-reports')
      .set('Authorization', 'Bearer not-a-real-token');
    expect(res.status).toBe(401);
  });
});
