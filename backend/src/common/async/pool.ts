export async function forEachPooled<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      try {
        await fn(items[index] as T, index);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.max(1, Math.min(Math.floor(limit), items.length)) },
      worker,
    ),
  );
  if (failure) throw (failure as { error: unknown }).error;
}

export function poolSize(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : fallback;
}
