import { HealthIndicatorService } from '@nestjs/terminus';

import { FileStoreHealthIndicator } from './file-store.health';

import type { ObjectStore } from '../../../common/storage/object-store';

const storeThat = (ping: (signal?: AbortSignal) => Promise<void>) =>
  new FileStoreHealthIndicator(new HealthIndicatorService(), {
    ping,
  } as unknown as ObjectStore);
const down = (reason: string) => ({ file_store: { status: 'down', reason } });
const refusal = (httpStatusCode: number, name = 'S3ServiceException') =>
  Object.assign(new Error('https://files.internal/bucket-a: secret detail'), {
    name,
    $metadata: { httpStatusCode },
  });

describe('FileStoreHealthIndicator', () => {
  it('is up when the store answers, and hands it a time limit', async () => {
    const ping = jest.fn((_signal?: AbortSignal) => Promise.resolve());
    await expect(storeThat(ping).check('file_store')).resolves.toEqual({
      file_store: { status: 'up' },
    });
    expect(ping.mock.calls.at(0)?.[0]).toBeInstanceOf(AbortSignal);
  });

  it('says the credentials were refused, the bucket is missing, or which status the store answered', async () => {
    await expect(
      storeThat(() => Promise.reject(refusal(403))).check('file_store'),
    ).resolves.toEqual(down('denied'));
    await expect(
      storeThat(() => Promise.reject(refusal(401))).check('file_store'),
    ).resolves.toEqual(down('denied'));
    await expect(
      storeThat(() => Promise.reject(refusal(404, 'NoSuchBucket'))).check('file_store'),
    ).resolves.toEqual(down('no_bucket'));
    await expect(
      storeThat(() => Promise.reject(refusal(503))).check('file_store'),
    ).resolves.toEqual(down('http_503'));
  });

  it('says unreachable when nothing answered at all', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.9:8333'), {
      code: 'ECONNREFUSED',
    });
    await expect(
      storeThat(() => Promise.reject(refused)).check('file_store'),
    ).resolves.toEqual(down('unreachable'));
  });

  it('gives up on a store that hangs when the time limit ends, instead of hanging the probe', async () => {
    const hangs = (signal?: AbortSignal) =>
      new Promise<void>((_resolve, reject) =>
        signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
        }),
      );
    const started = Date.now();
    await expect(storeThat(hangs).check('file_store')).resolves.toEqual(down('timeout'));
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  describe('how often it asks (the route is public, and a hosted store bills per request)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('asks a store that answered at most once a minute', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const ping = jest.fn(() => Promise.resolve());
      const indicator = storeThat(ping);
      await indicator.check('file_store');
      now += 59_999;
      await expect(indicator.check('file_store')).resolves.toEqual({
        file_store: { status: 'up' },
      });
      expect(ping).toHaveBeenCalledTimes(1);
      now += 1;
      await indicator.check('file_store');
      expect(ping).toHaveBeenCalledTimes(2);
    });

    it('never remembers a failure: the next probe asks again, and sees the store come back at once', async () => {
      const ping = jest
        .fn<Promise<void>, []>()
        .mockRejectedValueOnce(refusal(503))
        .mockResolvedValue(undefined);
      const indicator = storeThat(ping);
      await expect(indicator.check('file_store')).resolves.toEqual(down('http_503'));
      await expect(indicator.check('file_store')).resolves.toEqual({
        file_store: { status: 'up' },
      });
      expect(ping).toHaveBeenCalledTimes(2);
    });

    it('forgets an earlier answer once the store fails, so the outage is reported for as long as it lasts', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const ping = jest
        .fn<Promise<void>, []>()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValue(refusal(503));
      const indicator = storeThat(ping);
      await indicator.check('file_store');
      now += 60_000;
      await expect(indicator.check('file_store')).resolves.toEqual(down('http_503'));
      now += 1;
      await expect(indicator.check('file_store')).resolves.toEqual(down('http_503'));
      expect(ping).toHaveBeenCalledTimes(3);
    });
  });

  it("never repeats the store's address, bucket or error text (the route is public)", async () => {
    const answer = JSON.stringify(
      await storeThat(() => Promise.reject(refusal(403))).check('file_store'),
    );
    expect(answer).not.toMatch(/files\.internal|bucket-a|secret/);
  });
});
