import { describe, expect, it, vi } from 'vitest';

import {
  mergeModelViews,
  ModelViewWatcher,
  WATCH_BATCH,
  type ModelViewRow,
} from '@/lib/models/model-view-watch';

const STEP = 'u/p/bom-items/i/3d/1_bracket.step';
const STL = 'u/p/bom-items/i/3d/1_bracket.stl';
const PICTURE = 'data:image/png;base64,AAAA';

describe('mergeModelViews', () => {
  const list = [
    { id: 'a', name: 'Bracket', file3dPath: STEP },
    { id: 'b', name: 'Cover', file3dPath: 'u/p/2_cover.stl', thumbnailUrl: PICTURE },
    { id: 'c', name: 'Assembly' },
  ];

  it('gives a row its mesh, its analysed file and its picture, and leaves everything else of it alone', () => {
    const merged = mergeModelViews(list, [
      { id: 'a', file3dPath: STL, fileStepPath: STEP, thumbnailUrl: PICTURE },
    ]);
    expect(merged[0]).toEqual({
      id: 'a',
      name: 'Bracket',
      file3dPath: STL,
      fileStepPath: STEP,
      thumbnailUrl: PICTURE,
    });
    expect(merged[1]).toBe(list[1]);
    expect(merged[2]).toBe(list[2]);
    expect(list[0]).toEqual({ id: 'a', name: 'Bracket', file3dPath: STEP });
  });

  it('hands the same list back when nothing changed, so nothing is drawn again', () => {
    const same: ModelViewRow[] = [
      { id: 'a', file3dPath: STEP, fileStepPath: null, thumbnailUrl: null },
      {
        id: 'b',
        file3dPath: 'u/p/2_cover.stl',
        fileStepPath: null,
        thumbnailUrl: PICTURE,
      },
      { id: 'c', file3dPath: null, fileStepPath: null, thumbnailUrl: null },
      {
        id: 'not in the list',
        file3dPath: STL,
        fileStepPath: STEP,
        thumbnailUrl: PICTURE,
      },
    ];
    expect(mergeModelViews(list, same)).toBe(list);
    expect(mergeModelViews(list, [])).toBe(list);
  });

  it('takes away what the server no longer has (a model that was removed), leaving no empty field behind', () => {
    const merged = mergeModelViews(list, [
      { id: 'b', file3dPath: null, fileStepPath: null, thumbnailUrl: null },
    ]);
    expect(merged[1]).toEqual({ id: 'b', name: 'Cover' });
    expect(Object.keys(merged[1] ?? {})).not.toContain('thumbnailUrl');
  });
});

function setup(fetchViews: (ids: string[]) => Promise<ModelViewRow[] | null>) {
  const pending: { run: () => void; ms: number }[] = [];
  const apply = vi.fn();
  const fetched = vi.fn(fetchViews);
  const watcher = new ModelViewWatcher({
    fetchViews: fetched,
    apply,
    schedule: (run, ms) => {
      const entry = { run, ms };
      pending.push(entry);
      return entry;
    },
    cancel: (handle) => {
      const at = pending.indexOf(handle as (typeof pending)[number]);
      if (at >= 0) pending.splice(at, 1);
    },
  });
  const turn = async () => {
    pending.shift()?.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { watcher, apply, fetched, pending, turn };
}

describe('ModelViewWatcher', () => {
  const row: ModelViewRow = {
    id: 'a',
    file3dPath: STL,
    fileStepPath: STEP,
    thumbnailUrl: PICTURE,
  };

  it('asks about every waiting row in one call, every few seconds, and applies the answer', async () => {
    const { watcher, apply, fetched, pending, turn } = setup(() =>
      Promise.resolve([row]),
    );
    watcher.watch('a');
    watcher.watch('b');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.ms).toBe(4_000);
    await turn();
    expect(fetched).toHaveBeenCalledWith(['a', 'b']);
    expect(apply).toHaveBeenCalledWith([row]);
    expect(pending).toHaveLength(1);
  });

  it('stops when no row is waiting any more, and starts again with the next one', async () => {
    const { watcher, fetched, pending, turn } = setup(() => Promise.resolve([]));
    const stopA = watcher.watch('a');
    const stopAgain = watcher.watch('a');
    stopA();
    expect(watcher.size).toBe(1);
    stopA();
    expect(watcher.size).toBe(1);
    stopAgain();
    expect(watcher.size).toBe(0);
    expect(pending).toHaveLength(0);
    await turn();
    expect(fetched).not.toHaveBeenCalled();
    watcher.watch('c');
    expect(pending).toHaveLength(1);
  });

  it('does not ask again by itself after the last row stopped waiting while the server was being asked', async () => {
    let stop: () => void = () => undefined;
    const { watcher, pending, turn } = setup(() => {
      stop();
      return Promise.resolve([row]);
    });
    stop = watcher.watch('a');
    await turn();
    expect(pending).toHaveLength(0);
  });

  it('asks about at most a screenful at a time', async () => {
    const { watcher, fetched, turn } = setup(() => Promise.resolve([]));
    for (let n = 0; n < WATCH_BATCH + 20; n++) watcher.watch(`item-${n}`);
    await turn();
    expect(fetched.mock.calls[0]?.[0]).toHaveLength(WATCH_BATCH);
  });

  it('waits longer after each failure, and returns to its pace after a good answer', async () => {
    let answer: 'null' | 'throw' | 'ok' = 'null';
    const { watcher, apply, pending, turn } = setup(() => {
      if (answer === 'throw') return Promise.reject(new Error('offline'));
      return Promise.resolve(answer === 'ok' ? [row] : null);
    });
    watcher.watch('a');
    await turn();
    expect(pending[0]?.ms).toBe(8_000);
    answer = 'throw';
    await turn();
    expect(pending[0]?.ms).toBe(16_000);
    expect(apply).not.toHaveBeenCalled();
    answer = 'ok';
    await turn();
    expect(pending[0]?.ms).toBe(4_000);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
