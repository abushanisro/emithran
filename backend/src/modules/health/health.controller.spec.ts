import { configureApiPrefix } from '../../common/http/api-prefix';
import * as http from 'http';
import type { AddressInfo } from 'net';

import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TerminusModule } from '@nestjs/terminus';
import request from 'supertest';

import { DatabaseService } from '../../common/database/database.service';
import { HealthController } from './health.controller';
import { EngineHealthIndicator } from './indicators/engine.health';
import { DatabaseHealthIndicator } from './indicators/database.health';
import { FileStoreHealthIndicator } from './indicators/file-store.health';
import { OBJECT_STORE } from '../../common/storage/object-store';

type Behaviour = 'up' | 'http503' | 'hang';
class FakeEngine {
  behaviour: Behaviour = 'up';
  paths: string[] = [];
  private readonly sockets = new Set<import('net').Socket>();
  private readonly server = http.createServer((req, res) => {
    this.paths.push(req.url ?? '');
    if (this.behaviour === 'hang') return;
    res.statusCode = this.behaviour === 'http503' ? 503 : 200;
    res.end('{}');
  });
  url = '';

  async start(): Promise<void> {
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

const databaseReturning = (error: { message: string } | null) => ({
  getPrivilegedClient: () => ({
    from: () => ({
      select: () => ({ limit: () => ({ abortSignal: async () => ({ error }) }) }),
    }),
  }),
});

jest.setTimeout(30_000);

describe('HealthController: liveness and readiness', () => {
  let app: INestApplication | undefined;
  const cad = new FakeEngine();

  let database: ReturnType<typeof databaseReturning>;
  let cadConfigured: boolean;
  let storeFailure: Error | null;

  const server = () => app!.getHttpServer();

  async function boot(): Promise<void> {
    await app?.close();
    const moduleRef = await Test.createTestingModule({
      imports: [
        TerminusModule,
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          isGlobal: true,
          load: [
            () => ({ CAD_ENGINE_URL: cadConfigured ? cad.url : '', APP_ENV: 'stage' }),
          ],
        }),
      ],
      controllers: [HealthController],
      providers: [
        DatabaseHealthIndicator,
        EngineHealthIndicator,
        FileStoreHealthIndicator,
        { provide: DatabaseService, useValue: database },
        {
          provide: OBJECT_STORE,
          useValue: {
            ping: () => (storeFailure ? Promise.reject(storeFailure) : Promise.resolve()),
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApiPrefix(app);
    await app.init();
  }

  beforeAll(async () => {
    await cad.start();
  });
  afterAll(async () => {
    await cad.stop();
  });

  beforeEach(() => {
    cad.behaviour = 'up';
    cad.paths = [];
    cadConfigured = true;
    database = databaseReturning(null);
    storeFailure = null;
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe('GET /api/health/live', () => {
    it('is 200 and depends on nothing', async () => {
      await boot();
      const res = await request(server()).get('/api/health/live').expect(200);
      expect(res.body).toEqual({ status: 'ok', env: 'stage' });
    });

    it('stays 200 while readiness is failing (an outage must not restart a healthy process)', async () => {
      database = databaseReturning({ message: 'connection refused' });
      cad.behaviour = 'http503';
      await boot();

      await request(server()).get('/api/health/ready').expect(503);
      await request(server()).get('/api/health/live').expect(200);
    });
  });

  describe('GET /api/health/ready', () => {
    it('is 200 when the database, the file store and the CAD engine answer', async () => {
      await boot();
      const res = await request(server()).get('/api/health/ready').expect(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.info).toMatchObject({
        database: { status: 'up' },
        file_store: { status: 'up' },
        cad_engine: { status: 'up' },
      });
    });

    it('is 503 and names file_store when the store does not answer, while the process stays live', async () => {
      storeFailure = Object.assign(new Error('https://files.internal/bucket-a refused'), {
        $metadata: { httpStatusCode: 403 },
      });
      await boot();
      const res = await request(server() as http.Server)
        .get('/api/health/ready')
        .expect(503);
      const body = res.body as {
        error: { file_store: unknown };
        info: { database: { status: string } };
      };
      expect(body.error.file_store).toEqual({ status: 'down', reason: 'denied' });
      expect(body.info.database.status).toBe('up');
      expect(JSON.stringify(body)).not.toMatch(/files\.internal|bucket-a/);
      await request(server() as http.Server)
        .get('/api/health/live')
        .expect(200);
    });

    it('probes the CAD engine on its own /ready route', async () => {
      await boot();
      await request(server()).get('/api/health/ready').expect(200);
      expect(cad.paths).toEqual(['/ready']);
    });

    it('is 503 and names cad_engine when it answers an error status', async () => {
      cad.behaviour = 'http503';
      await boot();
      const res = await request(server()).get('/api/health/ready').expect(503);
      expect(res.body.error.cad_engine).toMatchObject({
        status: 'down',
        reason: 'http_503',
      });
      expect(res.body.info.database.status).toBe('up');
    });

    it('is 503 and names cad_engine when it is unreachable', async () => {
      const unreachable = new FakeEngine();
      await unreachable.start();
      const url = unreachable.url;
      await unreachable.stop();
      const listening = cad.url;
      cad.url = url;
      try {
        await boot();
        const res = await request(server()).get('/api/health/ready').expect(503);
        expect(res.body.error.cad_engine).toMatchObject({
          status: 'down',
          reason: 'unreachable',
        });
      } finally {
        cad.url = listening;
      }
    });

    it('times out a hanging engine in about 2 s instead of hanging the probe', async () => {
      cad.behaviour = 'hang';
      await boot();
      const started = Date.now();
      const res = await request(server()).get('/api/health/ready').expect(503);
      expect(Date.now() - started).toBeLessThan(
        process.platform === 'win32' ? 30_000 : 5_000,
      );
      expect(res.body.error.cad_engine).toMatchObject({
        status: 'down',
        reason: 'timeout',
      });
    });

    it('is 503 with a reason code when the database query fails', async () => {
      database = databaseReturning({ message: 'permission denied for table projects' });
      await boot();
      const res = await request(server()).get('/api/health/ready').expect(503);
      expect(res.body.error.database).toMatchObject({
        status: 'down',
        reason: 'query_failed',
      });
    });

    it('does not fail readiness for an engine with no URL configured, and says so', async () => {
      cadConfigured = false;
      await boot();
      const res = await request(server()).get('/api/health/ready').expect(200);
      expect(res.body.info.cad_engine).toEqual({ status: 'up', configured: false });
    });

    it('never reveals an engine address or a driver error message in the public response', async () => {
      cad.behaviour = 'http503';
      database = databaseReturning({
        message: 'password authentication failed for user "postgres" at 10.0.0.5',
      });
      await boot();
      const res = await request(server()).get('/api/health/ready').expect(503);
      const body = JSON.stringify(res.body);
      expect(body).not.toMatch(
        /127\.0\.0\.1|localhost|10\.0\.0\.5|password|postgres|ECONNREFUSED/i,
      );
    });
  });

  describe('GET /api/health (existing contract, unchanged)', () => {
    it('still answers 200 with the database indicator and ignores dependency state', async () => {
      cad.behaviour = 'http503';
      await boot();
      const res = await request(server()).get('/api/health').expect(200);
      expect(res.body).toMatchObject({
        status: 'ok',
        info: { database: { status: 'up' } },
      });
      expect(Object.keys(res.body.info)).toEqual(['database']);
    });
  });
});
