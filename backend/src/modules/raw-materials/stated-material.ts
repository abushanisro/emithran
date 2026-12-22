import {
  pickUnambiguousBest,
  rankMaterialMatches,
  type RankableMaterial,
} from './material-search-ranking';

export interface StatedCandidate extends RankableMaterial {
  materialType?: string | null;
  ultimateTensileStrength?: number | null;
  yieldTensileStrength?: number | null;
  hardness?: number | null;
  hardnessSystem?: string | null;
}

export interface StatedOption<T> {
  material: T;
  why: string;
}

export interface StatedMaterialMatch<T> {
  found: 'in_process' | 'elsewhere' | 'nowhere';
  material: T | null;
  reason: string;
  options: StatedOption<T>[];
}

const IDENTITY_TIERS: ReadonlySet<string> = new Set([
  'exact',
  'alias',
  'designation',
  'standard',
]);
const TEMPER = /^(t\d{1,4}|h\d{2,3})$/i;
const NUMBER_NAMES_ALONE = 3;
const MAX_OPTIONS = 5;

const tokens = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/(\d)\.(?=\d)/g, '$1§')
    .split(/[^a-z0-9§]+/)
    .filter(Boolean)
    .map((t) => t.replace(/§/g, '.'));

export function designationUnits(stated: string): string[] {
  const words = stated.split(/[\s,;/()]+/).filter(Boolean);
  const units: string[] = [];
  words.forEach((word, i) => {
    const unit = word
      .split('-')
      .filter((part) => !TEMPER.test(part))
      .join('-')
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
    if (!/\d/.test(unit) || TEMPER.test(unit)) return;
    const before = words[i - 1] ?? '';
    const short = /^\d{1,2}$/.test(unit) && /^[a-z]{1,2}$/i.test(before);
    if (short) units.push(`${before}${unit}`);
    else if (!/^\d$/.test(unit)) units.push(unit);
  });
  return [...new Set(units)];
}

const namesOf = (row: StatedCandidate): string[] =>
  tokens(
    [
      row.material,
      row.materialGrade,
      row.astmStandard,
      row.dinStandard,
      row.enStandard,
      row.jisStandard,
      row.materialDescription,
    ]
      .filter(Boolean)
      .join(' | '),
  );

function carries(names: readonly string[], unit: string): boolean {
  const wanted = tokens(unit).join('');
  for (let i = 0; i < names.length; i++) {
    let run = '';
    for (let j = i; j < names.length && j < i + 4; j++) {
      run += names[j];
      if (run === wanted) return true;
    }
  }
  const [core = '', number = '', suffix = ''] =
    /^[a-z]*(\d+(?:\.\d+)?)([a-z]*)$/
      .exec(wanted)
      ?.slice(0)
      .map((part, i) => (i === 0 ? part.replace(/^[a-z]+/, '') : part)) ?? [];
  if (number.replace('.', '').length < NUMBER_NAMES_ALONE) return false;
  return names.some((name) => {
    const theirs = name.replace(/^[a-z]+/, '');
    return (
      theirs === core ||
      (suffix === '' &&
        theirs.startsWith(number) &&
        /^[a-z]+$/.test(theirs.slice(number.length)))
    );
  });
}

const figure = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

const PROPERTIES: ReadonlyArray<{
  words: string;
  unit: string;
  of: (row: StatedCandidate) => number | null;
}> = [
  { words: 'density', unit: 'kg/m³', of: (row) => figure(row.densityKgM3) },
  {
    words: 'tensile strength',
    unit: 'MPa',
    of: (row) => figure(row.ultimateTensileStrength),
  },
  { words: 'yield strength', unit: 'MPa', of: (row) => figure(row.yieldTensileStrength) },
];

export function similarMaterials<T extends StatedCandidate>(
  reference: StatedCandidate,
  candidates: readonly T[],
  limit = MAX_OPTIONS,
): StatedOption<T>[] {
  const type = reference.materialType?.trim().toLowerCase() || null;
  const ofType = type
    ? candidates.filter((c) => c.materialType?.trim().toLowerCase() === type)
    : [];
  const pool = ofType.length > 0 ? ofType : candidates;
  const hardnessOf = (row: StatedCandidate) =>
    row.hardnessSystem && row.hardnessSystem === reference.hardnessSystem
      ? figure(row.hardness)
      : null;
  const compared = [
    ...PROPERTIES,
    { words: 'hardness', unit: reference.hardnessSystem ?? '', of: hardnessOf },
  ];
  return pool
    .map((material) => {
      const shared = compared.flatMap((p) => {
        const mine = p.of(material),
          theirs = p.of(reference);
        return mine != null && theirs != null
          ? [
              {
                ...p,
                mine,
                theirs,
                apart: Math.abs(mine - theirs) / Math.max(mine, theirs),
              },
            ]
          : [];
      });
      const apart =
        shared.length > 0
          ? shared.reduce((sum, p) => sum + p.apart, 0) / shared.length
          : Number.POSITIVE_INFINITY;
      const kind =
        ofType.length > 0
          ? `Same type (${reference.materialType?.trim()})`
          : 'Another type';
      const why =
        shared.length > 0
          ? `${kind}: ${shared.map((p) => `${p.words} ${p.mine} against ${p.theirs} ${p.unit}`.trim()).join(', ')}.`
          : `${kind}: no property on file to compare.`;
      return { material, why, apart, shared: shared.length };
    })
    .sort(
      (a, b) =>
        a.apart - b.apart ||
        b.shared - a.shared ||
        (a.material.material ?? '').localeCompare(b.material.material ?? ''),
    )
    .slice(0, limit)
    .map(({ material, why }) => ({ material, why }));
}

function identities<T extends StatedCandidate>(
  query: string,
  units: readonly string[],
  rows: readonly T[],
  aliasRowIds: ReadonlySet<string>,
) {
  const ranked = rankMaterialMatches(query, rows, {
    aliasRowIds: aliasRowIds.size > 0 ? new Set(aliasRowIds) : undefined,
  });
  return ranked.filter(
    (r) =>
      IDENTITY_TIERS.has(r.tier) &&
      (r.tier === 'alias' ||
        units.length === 0 ||
        units.some((unit) => carries(namesOf(r.row), unit))),
  );
}

export function matchStatedMaterial<T extends StatedCandidate>(
  stated: string,
  ofProcess: readonly T[],
  elsewhere: readonly T[],
  aliasRowIds: ReadonlySet<string> = new Set(),
): StatedMaterialMatch<T> {
  const text = stated.trim();
  const units = designationUnits(text);
  const searches = units.flatMap((unit) =>
    [unit, ...(/^[a-z]+-?(\d{3,}[a-z]?)$/i.exec(unit)?.slice(1) ?? [])].map((query) => ({
      query,
      unit,
    })),
  );
  const find = (rows: readonly T[]) => {
    const whole = identities(text, units, rows, aliasRowIds);
    const named = pickUnambiguousBest(whole).best;
    if (named) return { best: named, tied: [] as typeof whole };
    const found = searches.map(({ query, unit }) => {
      const kept = identities(query, [unit], rows, aliasRowIds);
      return { kept, best: pickUnambiguousBest(kept).best };
    });
    const bests = [
      ...new Map(
        found.flatMap((f) => (f.best ? [[f.best.row, f.best] as const] : [])),
      ).values(),
    ];
    if (bests.length === 1) return { best: bests[0]!, tied: [] as typeof whole };
    return {
      best: null,
      tied:
        bests.length > 1 ? bests : (found.find((f) => f.kept.length > 0)?.kept ?? whole),
    };
  };

  if (
    units.length === 0 &&
    identities(text, units, ofProcess, aliasRowIds).length === 0 &&
    identities(text, units, elsewhere, aliasRowIds).length === 0
  ) {
    return {
      found: 'nowhere',
      material: null,
      reason: `"${text}" names no grade to look up in the database.`,
      options: [],
    };
  }
  const here = find(ofProcess);
  if (here.best)
    return {
      found: 'in_process',
      material: here.best.row,
      reason: `Found in the database: ${here.best.reason}.`,
      options: [],
    };
  if (here.tied.length > 0) {
    return {
      found: 'in_process',
      material: null,
      reason: `The database holds more than one material that "${text}" could be, and they differ: choose the one that is meant.`,
      options: here.tied.slice(0, MAX_OPTIONS).map((r) => ({
        material: r.row,
        why: `${r.reason}${figure(r.row.densityKgM3) != null ? `; density ${r.row.densityKgM3} kg/m³` : ''}.`.replace(
          /^./,
          (c) => c.toUpperCase(),
        ),
      })),
    };
  }
  const there = find(elsewhere);
  const reference = there.best?.row ?? there.tied[0]?.row ?? null;
  if (!reference)
    return {
      found: 'nowhere',
      material: null,
      reason: `"${text}" is not in the database.`,
      options: [],
    };
  return {
    found: 'elsewhere',
    material: null,
    reason: `"${text}" is in the database as ${reference.material ?? 'a material'} (${reference.materialGroup ?? 'another group'}), which is not a material of this process. These are the process's materials closest to it.`,
    options: similarMaterials(reference, ofProcess),
  };
}
