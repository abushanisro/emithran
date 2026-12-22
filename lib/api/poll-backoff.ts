export const BACKOFF_CAP_MS = 30_000;

export function pollDelay(
  normalMs: number,
  lastAnswerFailed: boolean,
  failuresInARow: number,
): number {
  if (!lastAnswerFailed) return normalMs;
  return Math.min(
    normalMs * 2 ** Math.min(Math.max(failuresInARow, 1), 10),
    BACKOFF_CAP_MS,
  );
}
