import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

export function runWithRequestCache<T>(fn: () => T): T {
  return storage.getStore() ? fn() : storage.run(new Map(), fn);
}

export function runWithFreshRequestCache<T>(fn: () => T): T {
  return storage.run(new Map(), fn);
}

export function cachedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const cache = storage.getStore();
  if (!cache) return load();

  const hit = cache.get(key);
  if (hit) return hit as Promise<T>;

  const pending = load().catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, pending);
  return pending;
}

const scoped = new WeakMap<Map<string, Promise<unknown>>, Map<symbol, unknown>>();

export function requestScoped<T>(key: symbol, init: () => T): T | null {
  const cache = storage.getStore();
  if (!cache) return null;
  let values = scoped.get(cache);
  if (!values) {
    values = new Map();
    scoped.set(cache, values);
  }
  if (!values.has(key)) values.set(key, init());
  return values.get(key) as T;
}

export async function cachedBatch<V>(
  scope: string,
  ids: readonly string[],
  load: (missing: string[]) => Promise<Map<string, V>>,
): Promise<Map<string, V>> {
  const known = await cachedRead(
    `batch:${scope}`,
    async () => new Map<string, Promise<V | undefined>>(),
  );
  const missing = [...new Set(ids)].filter((id) => !known.has(id));
  if (missing.length > 0) {
    const batch = load(missing);
    for (const id of missing) {
      const one = batch.then((m) => m.get(id));
      one.catch(() => {
        if (known.get(id) === one) known.delete(id);
      });
      known.set(id, one);
    }
  }
  const out = new Map<string, V>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const v = await known.get(id);
      if (v !== undefined) out.set(id, v);
    }),
  );
  return out;
}
