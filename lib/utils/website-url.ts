const PLACEHOLDER_VALUES = new Set([
  'not specified',
  'not available',
  'n/a',
  'na',
  'none',
  'nil',
  'tbd',
  '-',
  '--',
  'unknown',
]);

export function normalizeWebsiteUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/\s/.test(trimmed) || !trimmed.includes('.')) return null;
  return `https://${trimmed}`;
}
