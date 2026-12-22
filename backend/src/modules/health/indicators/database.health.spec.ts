import { HealthCheckError } from '@nestjs/terminus';
import { DatabaseHealthIndicator } from './database.health';

function indicatorAnswering(
  ...answers: Array<{ error: { message: string } | null } | 'throw'>
) {
  const calls = { n: 0 };
  const query = {
    select: () => query,
    limit: () => query,
    abortSignal: () => {
      const a = answers[Math.min(calls.n++, answers.length - 1)];
      return a === 'throw'
        ? Promise.reject(new Error('socket hang up'))
        : Promise.resolve(a);
    },
  };
  const db = { getPrivilegedClient: () => ({ from: () => query }) };
  return { indicator: new DatabaseHealthIndicator(db as never), calls };
}

describe('DatabaseHealthIndicator.isReachable', () => {
  it('is up when the first query answers', async () => {
    const { indicator, calls } = indicatorAnswering({ error: null });
    await expect(indicator.isReachable('database')).resolves.toEqual({
      database: { status: 'up' },
    });
    expect(calls.n).toBe(1);
  });

  it('forgives one slow answer: a timeout then an answer is up', async () => {
    const { indicator, calls } = indicatorAnswering(
      { error: { message: 'AbortError: timeout' } },
      { error: null },
    );
    await expect(indicator.isReachable('database')).resolves.toEqual({
      database: { status: 'up' },
    });
    expect(calls.n).toBe(2);
  });

  it('is down with reason timeout when both tries time out', async () => {
    const { indicator, calls } = indicatorAnswering({
      error: { message: 'The operation was aborted due to timeout' },
    });
    const err = await indicator.isReachable('database').catch((e) => e);
    expect(err).toBeInstanceOf(HealthCheckError);
    expect(err.causes).toEqual({ database: { status: 'down', reason: 'timeout' } });
    expect(calls.n).toBe(2);
  });

  it('retries an unreachable data API once, then reports unreachable', async () => {
    const { indicator, calls } = indicatorAnswering('throw');
    const err = await indicator.isReachable('database').catch((e) => e);
    expect(err.causes).toEqual({ database: { status: 'down', reason: 'unreachable' } });
    expect(calls.n).toBe(2);
  });

  it('does not retry a query the database rejects, and never leaks the driver message', async () => {
    const { indicator, calls } = indicatorAnswering({
      error: { message: 'permission denied for table projects' },
    });
    const err = await indicator.isReachable('database').catch((e) => e);
    expect(err.causes).toEqual({ database: { status: 'down', reason: 'query_failed' } });
    expect(calls.n).toBe(1);
  });
});
