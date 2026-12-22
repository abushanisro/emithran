const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const INVISIBLE = /\p{Cf}/gu;
const TAG_CHARS = /[<>]/g;

export function modelText(value: unknown, max: number): string {
  const text = String(value ?? '')
    .replace(CONTROL, ' ')
    .replace(INVISIBLE, '')
    .replace(TAG_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export const MODEL_DATA_MAX_STRING = 3_000;

export function modelData(value: unknown, maxString = MODEL_DATA_MAX_STRING): unknown {
  if (typeof value === 'string') return modelText(value, maxString);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => modelData(v, maxString));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        modelData(v, maxString),
      ]),
    );
  }
  return value;
}
