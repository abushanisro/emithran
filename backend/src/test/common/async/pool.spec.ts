import { forEachPooled, poolSize } from '../../../common/async/pool';

const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('a bounded worker pool', () => {
  it('runs every item, never more than the limit at once, and as many at once as the limit allows', async () => {
    let running = 0,
      most = 0;
    const done: number[] = [];
    await forEachPooled([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (n) => {
      running++;
      most = Math.max(most, running);
      await tick(5);
      done.push(n);
      running--;
    });
    expect(done.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(most).toBe(4);
  });

  it('takes about the time of the batches, not the sum', async () => {
    const started = Date.now();
    await forEachPooled(
      Array.from({ length: 8 }, (_, i) => i),
      4,
      () => tick(40),
    );
    expect(Date.now() - started).toBeLessThan(8 * 40 * 0.6);
  });

  it('an item that throws stops no other; the first error is thrown once all have run', async () => {
    const seen: number[] = [];
    await expect(
      forEachPooled([1, 2, 3, 4], 2, async (n) => {
        seen.push(n);
        if (n === 2) throw new Error('two');
        await tick(1);
      }),
    ).rejects.toThrow('two');
    expect(seen.sort()).toEqual([1, 2, 3, 4]);
  });

  it('nothing to run is nothing to wait for; the size from the environment is 1 to 16, else the default', async () => {
    await expect(
      forEachPooled([], 4, () => Promise.reject(new Error('never'))),
    ).resolves.toBeUndefined();
    expect(poolSize('6', 4)).toBe(6);
    expect(poolSize(undefined, 4)).toBe(4);
    for (const bad of ['0', '17', '2.5', 'x', '']) expect(poolSize(bad, 4)).toBe(4);
  });
});
