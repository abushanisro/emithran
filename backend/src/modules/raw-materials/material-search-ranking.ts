import { polymerSymbolVariants } from './material-polymer-symbols';
import { expandSearchTermSpellingVariants } from './material-search-spelling';
import { shapeRankForFamily } from './constants/material-shape-ranking';

export interface RankableMaterial {
  id?: string;
  material?: string | null;
  materialGrade?: string | null;
  materialGroup?: string | null;
  materialDescription?: string | null;
  astmStandard?: string | null;
  dinStandard?: string | null;
  enStandard?: string | null;
  jisStandard?: string | null;
  shape?: string | null;
  densityKgM3?: number | null;
  hasCost?: boolean;
}

type MaterialMatchTier =
  'exact' | 'alias' | 'designation' | 'standard' | 'partial' | 'descriptive';

export interface RankedMaterial<T extends RankableMaterial> {
  row: T;
  score: number;
  tier: MaterialMatchTier;
  reason: string;
  shapeRank: number;
}

const TIER_BASE: Record<MaterialMatchTier, number> = {
  exact: 1000,
  alias: 900,
  designation: 700,
  standard: 600,
  partial: 400,
  descriptive: 100,
};
const PARTIAL_HALF_BASE = 250;

const FILLER_TOKENS = new Set(['generic']);

export function designationTokens(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function normalizeDesignation(text: string | null | undefined): string {
  return (text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

type TokenMatch = { matched: number; whole: number; total: number };

function matchWords(queryWords: string[][], fieldTokens: string[]): TokenMatch {
  const set = new Set(fieldTokens);
  let matched = 0;
  let whole = 0;
  for (const word of queryWords) {
    const wholeAll = word.every((t) => set.has(t));
    const prefixAll = word.every(
      (t) => set.has(t) || (t.length >= 3 && fieldTokens.some((f) => f.startsWith(t))),
    );
    if (wholeAll) whole++;
    if (prefixAll) matched++;
  }
  return { matched, whole, total: queryWords.length };
}

function queryWordsOf(variant: string): string[][] {
  return variant
    .split(/[\s,\-\/()]+/)
    .map((w) => meaningful(designationTokens(w)).filter((t) => t.length >= 2))
    .filter((tokens) => tokens.length > 0);
}

function meaningful(tokens: string[]): string[] {
  return tokens.filter((t) => !FILLER_TOKENS.has(t));
}

interface Scored {
  score: number;
  tier: MaterialMatchTier;
  reason: string;
}

function scoreAgainstVariant(variant: string, row: RankableMaterial): Scored | null {
  const qWords = queryWordsOf(variant);
  const qNorm = normalizeDesignation(variant);
  if (!qNorm) return null;

  const identity: Array<[string, string]> = [];
  if (row.material) identity.push(['material', row.material]);
  if (row.materialGrade) identity.push(['grade', row.materialGrade]);

  for (const [, text] of identity) {
    const stripped = text.replace(/^generic\s+/i, '');
    if (
      normalizeDesignation(text) === qNorm ||
      normalizeDesignation(stripped) === qNorm
    ) {
      return { score: TIER_BASE.exact, tier: 'exact', reason: `exact name "${text}"` };
    }
  }
  if (qWords.length === 0) return null;

  const namesDesignation = qWords.some((w) => w.some((t) => /\d/.test(t)));
  const bonus = (candidateTokenCount: number, matched: number) =>
    namesDesignation
      ? Math.round((99 * matched) / Math.max(candidateTokenCount, matched, 1))
      : 0;

  let best: Scored | null = null;
  const consider = (s: Scored) => {
    if (!best || s.score > best.score) best = s;
  };

  for (const [field, text] of identity) {
    const fTokens = meaningful(designationTokens(text));
    const m = matchWords(qWords, fTokens);
    if (m.matched === 0) continue;
    if (m.whole === m.total) {
      consider({
        score: TIER_BASE.designation + bonus(fTokens.length, m.total),
        tier: 'designation',
        reason: `designation "${variant.trim()}" in ${field} "${text}"`,
      });
    } else if (m.matched === m.total) {
      consider({
        score: TIER_BASE.partial + bonus(fTokens.length, m.total),
        tier: 'partial',
        reason: `"${variant.trim()}" starts words in ${field} "${text}"`,
      });
    } else if (m.matched >= Math.max(1, Math.floor(m.total / 2))) {
      consider({
        score: PARTIAL_HALF_BASE + Math.round((99 * m.matched) / m.total),
        tier: 'partial',
        reason: `${m.matched}/${m.total} words of "${variant.trim()}" in ${field} "${text}"`,
      });
    }
  }

  const standards: Array<[string, string | null | undefined]> = [
    ['ASTM', row.astmStandard],
    ['DIN', row.dinStandard],
    ['EN', row.enStandard],
    ['JIS', row.jisStandard],
  ];
  for (const [label, text] of standards) {
    if (!text) continue;
    const fTokens = designationTokens(text);
    const m = matchWords(qWords, fTokens);
    if (m.total > 0 && m.whole === m.total) {
      consider({
        score: TIER_BASE.standard + bonus(fTokens.length, m.total),
        tier: 'standard',
        reason: `${label} standard "${text}"`,
      });
    }
  }

  if (!best) {
    const desc = designationTokens(
      `${row.materialGroup ?? ''} ${row.materialDescription ?? ''}`,
    );
    const m = matchWords(qWords, desc);
    if (m.total > 0 && m.matched === m.total) {
      consider({
        score: TIER_BASE.descriptive,
        tier: 'descriptive',
        reason: 'group/description text',
      });
    }
  }
  return best;
}

interface RankOptions {
  family?: string;
  aliasRowIds?: ReadonlySet<string>;
}

export function rankMaterialMatches<T extends RankableMaterial>(
  query: string,
  rows: readonly T[],
  opts: RankOptions = {},
): RankedMaterial<T>[] {
  const q = query.trim();
  const variants = [
    ...new Set(
      [q, ...polymerSymbolVariants(q)].flatMap(expandSearchTermSpellingVariants),
    ),
  ].filter(Boolean);
  const ranked: RankedMaterial<T>[] = [];

  for (const row of rows) {
    let best: Scored | null = null;
    if (row.id && opts.aliasRowIds?.has(row.id)) {
      best = { score: TIER_BASE.alias, tier: 'alias', reason: 'registered alias' };
    }
    for (const v of variants) {
      const s = scoreAgainstVariant(v, row);
      if (s && (!best || s.score > best.score)) best = s;
    }
    if (!best) continue;
    ranked.push({
      row,
      score: best.score,
      tier: best.tier,
      reason: best.reason,
      shapeRank: opts.family ? shapeRankForFamily(row.shape, opts.family) : 0,
    });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      Number(!!b.row.hasCost) - Number(!!a.row.hasCost) ||
      a.shapeRank - b.shapeRank ||
      Number(b.row.densityKgM3 != null) - Number(a.row.densityKgM3 != null) ||
      (a.row.material ?? '').localeCompare(b.row.material ?? '') ||
      (a.row.id ?? '').localeCompare(b.row.id ?? ''),
  );
  return ranked;
}

interface BestPick<T extends RankableMaterial> {
  best: RankedMaterial<T> | null;
  ambiguous: RankedMaterial<T>[];
  divergentAlternatives: RankedMaterial<T>[];
}

const DENSITY_TOLERANCE = 0.01;

function densitiesDiverge(a?: number | null, b?: number | null): boolean {
  if (a == null || b == null || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) > DENSITY_TOLERANCE;
}

export function pickUnambiguousBest<T extends RankableMaterial>(
  ranked: readonly RankedMaterial<T>[],
): BestPick<T> {
  if (ranked.length === 0)
    return { best: null, ambiguous: [], divergentAlternatives: [] };
  const top = ranked[0];
  const tied = ranked.filter(
    (r) =>
      r.score === top.score &&
      r.shapeRank === top.shapeRank &&
      !!r.row.hasCost === !!top.row.hasCost,
  );
  if (tied.some((r) => densitiesDiverge(r.row.densityKgM3, top.row.densityKgM3))) {
    return { best: null, ambiguous: tied, divergentAlternatives: [] };
  }
  const divergentAlternatives = ranked
    .slice(1)
    .filter(
      (r) =>
        r.tier === top.tier && densitiesDiverge(r.row.densityKgM3, top.row.densityKgM3),
    )
    .slice(0, 5);
  return { best: top, ambiguous: [], divergentAlternatives };
}

interface OrderedByRelevance<T> {
  item: T;
  tier: MaterialMatchTier | 'substring';
  reason: string;
  isBest: boolean;
}

export function orderByRelevance<T>(
  query: string,
  items: readonly T[],
  toRankable: (item: T) => RankableMaterial,
  opts: RankOptions = {},
): OrderedByRelevance<T>[] {
  const wrapped = items.map((item) => ({ ...toRankable(item), __item: item }));
  const ranked = rankMaterialMatches(query, wrapped, opts);
  const best = pickUnambiguousBest(ranked).best;
  const seen = new Set<T>();
  const out: OrderedByRelevance<T>[] = [];
  for (const r of ranked) {
    seen.add(r.row.__item);
    out.push({ item: r.row.__item, tier: r.tier, reason: r.reason, isBest: r === best });
  }
  for (const item of items) {
    if (!seen.has(item))
      out.push({
        item,
        tier: 'substring',
        reason: 'text contains search term',
        isBest: false,
      });
  }
  return out;
}

export function rankableFromDbRow(row: Record<string, unknown>): RankableMaterial {
  const num = (v: unknown): number | null => {
    const n = typeof v === 'string' ? parseFloat(v) : (v as number | null | undefined);
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  };
  const densityG = num(row.density);
  const cost = [row.cost, row.cost_india, row.cost_usa]
    .map(num)
    .some((c) => c != null && c > 0);
  return {
    id: row.id as string,
    material: (row.grade as string | null) ?? null,
    materialGrade: (row.name as string | null) ?? null,
    materialGroup: (row.material_group as string | null) ?? null,
    materialDescription: (row.material_description as string | null) ?? null,
    astmStandard: (row.astm_standard as string | null) ?? null,
    dinStandard: (row.din_standard as string | null) ?? null,
    enStandard: (row.en_standard as string | null) ?? null,
    jisStandard: (row.jis_standard as string | null) ?? null,
    shape: (row.shape as string | null) ?? null,
    densityKgM3: num(row.density_kg_m3) ?? (densityG != null ? densityG * 1000 : null),
    hasCost: cost,
  };
}
