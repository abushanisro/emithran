export class CallerTtlCache {
  private readonly entries = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
    private readonly now: () => number = Date.now,
  ) {}

  static callerOf(accessToken: string): string | null {
    const part = accessToken.split('.')[1];
    if (!part) return null;
    try {
      const sub = (
        JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { sub?: unknown }
      ).sub;
      return typeof sub === 'string' && sub.length > 0 ? sub : null;
    } catch {
      return null;
    }
  }

  async get<T>(accessToken: string, name: string, load: () => Promise<T>): Promise<T> {
    const caller = CallerTtlCache.callerOf(accessToken);
    if (!caller) return load();
    const key = `${caller}\u0000${name}`;
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value as Promise<T>;
    const value = load();
    this.entries.set(key, { at: this.now(), value });
    if (this.entries.size > this.maxEntries)
      this.entries.delete(this.entries.keys().next().value as string);
    try {
      return await value;
    } catch (error) {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
      throw error;
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

export function ClearsCallerCache(field: string): MethodDecorator {
  return (_target, _key, descriptor: PropertyDescriptor) => {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;
    descriptor.value = async function (
      this: Record<string, CallerTtlCache>,
      ...args: unknown[]
    ) {
      try {
        return await original.apply(this, args);
      } finally {
        this[field].clear();
      }
    };
  };
}
