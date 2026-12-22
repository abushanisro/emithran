import { AxiosError, type AxiosResponse } from 'axios';

import * as http from 'node:http';
import * as net from 'node:net';
import type { AddressInfo } from 'node:net';

import { isServiceUnavailable } from './circuit-breaker';
import {
  cadEngineHttp,
  engineMayAnswerLater,
  EngineSilentError,
  retryOnRateLimit,
  watched,
  type EngineWatch,
} from './engine-http';

const rateLimited = (headers: Record<string, string> = {}) =>
  new AxiosError('Too many requests', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 429,
    headers,
  } as unknown as AxiosResponse);

describe('retryOnRateLimit', () => {
  const noWait = jest.fn<Promise<void>, [number]>().mockResolvedValue(undefined);
  beforeEach(() => noWait.mockClear());

  it('returns the first answer without waiting', async () => {
    await expect(
      retryOnRateLimit(() => Promise.resolve('ok'), [10], noWait),
    ).resolves.toBe('ok');
    expect(noWait).not.toHaveBeenCalled();
  });

  it('waits and tries again after a 429, using the configured delays in order', async () => {
    const attempt = jest
      .fn()
      .mockRejectedValueOnce(rateLimited())
      .mockRejectedValueOnce(rateLimited())
      .mockResolvedValue('ok');
    await expect(retryOnRateLimit(attempt, [10, 20, 30], noWait)).resolves.toBe('ok');
    expect(noWait.mock.calls.map(([ms]) => ms)).toEqual([10, 20]);
  });

  it("prefers the engine's Retry-After, capped", async () => {
    const attempt = jest
      .fn()
      .mockRejectedValueOnce(rateLimited({ 'retry-after': '7' }))
      .mockRejectedValueOnce(rateLimited({ 'retry-after': '600' }))
      .mockResolvedValue('ok');
    await retryOnRateLimit(attempt, [1, 1, 1], noWait);
    expect(noWait.mock.calls.map(([ms]) => ms)).toEqual([7_000, 60_000]);
  });

  it('gives up with the 429 once the delays are used', async () => {
    const attempt = jest.fn().mockRejectedValue(rateLimited());
    await expect(retryOnRateLimit(attempt, [1, 1], noWait)).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it('does not retry any other failure', async () => {
    const attempt = jest.fn().mockRejectedValue(new Error('boom'));
    await expect(retryOnRateLimit(attempt, [1], noWait)).rejects.toThrow('boom');
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

describe('watched: a long engine call ends once the engine has been silent too long', () => {
  const watch: EngineWatch = {
    fromTimeoutMs: 0,
    everyMs: 10,
    probeTimeoutMs: 10,
    silentMs: 60,
  };
  const never = (signal: AbortSignal) =>
    new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        reject(new Error('canceled'));
      });
    });
  const after = <T>(ms: number, value: T) =>
    new Promise<T>((resolve) => {
      setTimeout(() => {
        resolve(value);
      }, ms);
    });

  it('ends the call with EngineSilentError when the engine answers nothing, and says for how long', async () => {
    const started = Date.now();
    const error = await watched(never, () => Promise.resolve(false), watch).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(EngineSilentError);
    expect((error as Error).message).toMatch(/has not answered for \d+ s/);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(isServiceUnavailable(error)).toBe(true);
    expect(engineMayAnswerLater(error)).toBe(true);
  });

  it('a question that fails counts as no answer', async () => {
    await expect(
      watched(never, () => Promise.reject(new Error('ECONNREFUSED')), watch),
    ).rejects.toBeInstanceOf(EngineSilentError);
  });

  it('leaves a call alone for as long as the engine answers, however long the call takes', async () => {
    const asked = jest.fn().mockResolvedValue(true);
    await expect(watched(() => after(200, 'programs'), asked, watch)).resolves.toBe(
      'programs',
    );
    expect(asked.mock.calls.length).toBeGreaterThan(3);
  });

  it('counts the silence from the last answer, not from the start of the call', async () => {
    let heard = true;
    setTimeout(() => {
      heard = false;
    }, 100);
    const started = Date.now();
    await expect(
      watched(never, () => Promise.resolve(heard), watch),
    ).rejects.toBeInstanceOf(EngineSilentError);
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
  });

  it("gives the call's own failure when the engine was not silent, and stops asking once the call is over", async () => {
    const asked = jest.fn().mockResolvedValue(true);
    await expect(
      watched(() => Promise.reject(new Error('422 not a solid')), asked, watch),
    ).rejects.toThrow('422 not a solid');
    const calls = asked.mock.calls.length;
    await after(50, null);
    expect(asked.mock.calls.length).toBe(calls);
  });
});

describe('cadEngineHttp: the watch on a real socket', () => {
  const env = {
    silent: process.env.ENGINE_SILENT_MS,
    every: process.env.ENGINE_WATCH_EVERY_MS,
  };
  beforeAll(() => {
    process.env.ENGINE_SILENT_MS = '300';
    process.env.ENGINE_WATCH_EVERY_MS = '50';
  });
  afterAll(() => {
    if (env.silent === undefined) delete process.env.ENGINE_SILENT_MS;
    else process.env.ENGINE_SILENT_MS = env.silent;
    if (env.every === undefined) delete process.env.ENGINE_WATCH_EVERY_MS;
    else process.env.ENGINE_WATCH_EVERY_MS = env.every;
  });
  const listening = (server: net.Server) =>
    new Promise<number>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve((server.address() as AddressInfo).port);
      });
    });

  it('a ten-minute call to an engine whose process is gone behind an open socket ends in about a second, not in ten minutes', async () => {
    const sockets: net.Socket[] = [];
    const dead = net.createServer((socket) => {
      sockets.push(socket);
    });
    const port = await listening(dead);
    const started = Date.now();
    const error = await cadEngineHttp
      .post(
        `http://127.0.0.1:${port}/analyze/geometry`,
        { model: 'x' },
        { timeout: 600_000 },
      )
      .catch((e: unknown) => e);
    const took = Date.now() - started;
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => {
      dead.close(resolve);
    });
    expect(error).toBeInstanceOf(EngineSilentError);
    expect(took).toBeLessThan(3_000);
  });

  it('a call the engine takes long over is answered, while its /health goes on answering', async () => {
    let asked = 0;
    const busy = http.createServer((request, response) => {
      if (request.url === '/health') {
        asked++;
        response.end('{"status":"healthy"}');
        return;
      }
      setTimeout(() => {
        response.setHeader('content-type', 'application/json');
        response.end('{"programs":2}');
      }, 900);
    });
    const port = await listening(busy);
    const answer = await cadEngineHttp.post(
      `http://127.0.0.1:${port}/cam/generate`,
      { model: 'x' },
      { timeout: 600_000, headers: { 'X-API-Key': 'k' } },
    );
    await new Promise((resolve) => {
      busy.close(resolve);
    });
    expect(answer.data).toEqual({ programs: 2 });
    expect(asked).toBeGreaterThan(5);
  });

  it('a short call is not watched: it ends by its own timeout', async () => {
    let asked = 0;
    const quick = http.createServer((request, response) => {
      if (request.url === '/health') asked++;
      response.end('{}');
    });
    const port = await listening(quick);
    await cadEngineHttp.get(`http://127.0.0.1:${port}/analyze/progress/r1`, {
      timeout: 5_000,
    });
    await new Promise((resolve) => {
      quick.close(resolve);
    });
    expect(asked).toBe(0);
  });
});
