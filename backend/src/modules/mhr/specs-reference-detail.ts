import type { MHRReferenceDetailDto } from './dto/mhr-response.dto';

const SOURCE_KEYS = ['source', 'press_data_source'];

const REGION_OF_LOCATION: Record<string, string> = {
  usa: 'USA',
  india: 'IND',
  china: 'CHN',
  mexico: 'MEX',
  france: 'FRA',
};

export function pickRegionalReferenceRow<T extends { source_region?: string | null }>(
  rows: T[],
  location: string | null | undefined,
): T | null {
  if (rows.length === 1) return rows[0]!;
  const own =
    REGION_OF_LOCATION[
      String(location ?? '')
        .trim()
        .toLowerCase()
    ];
  for (const region of ['USA', own]) {
    if (!region) continue;
    const hits = rows.filter((r) => r.source_region === region);
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) return null;
  }
  return null;
}

export function specsReferenceDetail(
  specs: unknown,
  benchmarkSourceKey: string | null | undefined,
): MHRReferenceDetailDto {
  if (!specs || typeof specs !== 'object' || Array.isArray(specs)) {
    return { found: false, sourceKey: null, raw: null };
  }
  const raw: Record<string, any> = {};
  let source: string | null = null;
  for (const [k, v] of Object.entries(specs as Record<string, any>)) {
    if (SOURCE_KEYS.includes(k)) source ??= typeof v === 'string' ? v : null;
    else raw[k] = v;
  }
  if (Object.keys(raw).length === 0) return { found: false, sourceKey: null, raw: null };
  return { found: true, sourceKey: source ?? benchmarkSourceKey ?? null, raw };
}
