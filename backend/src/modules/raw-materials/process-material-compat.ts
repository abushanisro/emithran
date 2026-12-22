import { polymerNamesIn } from './material-polymer-symbols';
import { expandSearchTermSpellingVariants } from './material-search-spelling';

export interface MaterialRow {
  material_type: string | null;
  material_class: string | null;
  material_group: string | null;
}

export interface CompatRules {
  kinds: ReadonlyMap<string, { type: string; materialClass: string }>;
  classesOf: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface StatedMaterial {
  type: string;
  materialClass: string;
  by: 'name' | 'symbol' | 'spelling';
}

export type CompatVerdict = 'made' | 'not_made' | 'unknown';

const NOT_A_MATERIAL = new Set([
  'thermoplastic',
  'thermoplastics',
  'thermoset',
  'dental',
  'default',
  'heat resistant',
]);

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const kindKey = (type: string): string => plain(type.split(/\s+-\s*|\s*-\s+|,/)[0] ?? '');

export function compatRules(
  rows: readonly MaterialRow[],
  links: readonly { processGroup: string; materialGroup: string }[],
): CompatRules {
  const seen = new Map<string, { type: string; classes: Set<string> }>();
  const classesIn = new Map<string, Set<string>>();
  for (const row of rows) {
    const materialClass = row.material_class?.trim();
    if (!materialClass) continue;
    if (row.material_group) {
      const held = classesIn.get(row.material_group) ?? new Set<string>();
      held.add(materialClass);
      classesIn.set(row.material_group, held);
    }
    const key = row.material_type ? kindKey(row.material_type) : '';
    if (key === '' || NOT_A_MATERIAL.has(key)) continue;
    const kind = seen.get(key) ?? {
      type: row.material_type?.split(/\s+-\s*|\s*-\s+|,/)[0]?.trim() ?? key,
      classes: new Set<string>(),
    };
    kind.classes.add(materialClass);
    seen.set(key, kind);
  }
  const kinds = new Map<string, { type: string; materialClass: string }>();
  for (const [key, kind] of seen) {
    if (kind.classes.size !== 1) continue;
    for (const materialClass of kind.classes)
      kinds.set(key, { type: kind.type, materialClass });
  }
  const classesOf = new Map<string, Set<string>>();
  for (const link of links) {
    const made = classesOf.get(link.processGroup) ?? new Set<string>();
    for (const materialClass of classesIn.get(link.materialGroup) ?? [])
      made.add(materialClass);
    classesOf.set(link.processGroup, made);
  }
  return { kinds, classesOf };
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const cell = Math.min(
        (previous[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      row.push(cell);
      if (cell < least) least = cell;
    }
    if (least > limit) return limit + 1;
    previous = row;
  }
  return previous[b.length] ?? limit + 1;
}

const NEAR_SPELLING_MIN = 8;
const NEAR_SPELLING_EDITS = 2;

export function resolveStatedMaterial(
  text: string | null | undefined,
  rules: Pick<CompatRules, 'kinds'>,
): StatedMaterial | null {
  const words = plain(text ?? '')
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) return null;
  const said = new Set<string>();
  const joined = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 3 && i + n <= words.length; n++)
      said.add(words.slice(i, i + n).join(' '));
    if (i + 1 < words.length) joined.add(`${words[i] ?? ''}${words[i + 1] ?? ''}`);
  }
  const candidates = [...said, ...joined].flatMap((candidate) =>
    expandSearchTermSpellingVariants(candidate),
  );

  const decide = (
    keys: Iterable<string>,
    by: StatedMaterial['by'],
  ): StatedMaterial | null | undefined => {
    const found = [...new Set(keys)].flatMap((key) => {
      const kind = rules.kinds.get(key);
      return kind ? [{ key, ...kind }] : [];
    });
    if (found.length === 0) return undefined;
    if (new Set(found.map((kind) => kind.materialClass)).size > 1) return null;
    const best = found.reduce((a, b) =>
      b.key.length > a.key.length || (b.key.length === a.key.length && b.key < a.key)
        ? b
        : a,
    );
    return { type: best.type, materialClass: best.materialClass, by };
  };

  const named = decide(candidates, 'name');
  if (named !== undefined) return named;
  const symbol = decide(polymerNamesIn(text ?? '').map(kindKey), 'symbol');
  if (symbol !== undefined) return symbol;

  const near = new Set<string>();
  for (const candidate of [...words, ...joined]) {
    if (candidate.length < NEAR_SPELLING_MIN) continue;
    let least = NEAR_SPELLING_EDITS + 1;
    let at: string[] = [];
    for (const key of rules.kinds.keys()) {
      if (key.length < NEAR_SPELLING_MIN || key.includes(' ')) continue;
      const distance = editDistance(candidate, key, NEAR_SPELLING_EDITS);
      if (distance < least) {
        least = distance;
        at = [key];
      } else if (distance === least && distance <= NEAR_SPELLING_EDITS) at.push(key);
    }
    if (at.length === 1) for (const key of at) near.add(key);
  }
  return decide(near, 'spelling') ?? null;
}

export function compatVerdict(
  rules: Pick<CompatRules, 'classesOf'>,
  processGroup: string,
  materialClass: string | null | undefined,
): CompatVerdict {
  const made = rules.classesOf.get(processGroup);
  if (!materialClass || !made || made.size === 0) return 'unknown';
  return made.has(materialClass) ? 'made' : 'not_made';
}

const CLASS_WORDS: Readonly<Record<string, string>> = {
  Ferrous: 'ferrous metal',
  'Non-Ferrous': 'non-ferrous metal',
  'Plastic & Rubber': 'plastic or rubber',
};
export const classWords = (materialClass: string): string =>
  CLASS_WORDS[materialClass] ?? materialClass.toLowerCase();

export function whyNotMade(
  rules: Pick<CompatRules, 'classesOf'>,
  processGroup: string,
  material: StatedMaterial,
): string {
  const made = [...(rules.classesOf.get(processGroup) ?? [])].sort().map(classWords);
  const makes =
    made.length > 1
      ? `${made.slice(0, -1).join(', ')} and ${made[made.length - 1] ?? ''}`
      : (made[0] ?? 'other');
  return `${processGroup} makes ${makes} parts; ${material.type} is ${classWords(material.materialClass)}.`;
}

export function groupsThatMake(
  rules: Pick<CompatRules, 'classesOf'>,
  choices: readonly string[],
  material: StatedMaterial,
): string[] {
  return choices.filter(
    (group) => compatVerdict(rules, group, material.materialClass) !== 'not_made',
  );
}

export function planRuledOut(
  rules: Pick<CompatRules, 'classesOf'>,
  processGroup: string,
  grade: { name: string; materialClass: string | null },
  stated: { written: string; material: StatedMaterial } | null,
  listed: readonly string[],
): string | null {
  const instead = (materialClass: string): string => {
    const groups = listed.filter(
      (group) => compatVerdict(rules, group, materialClass) === 'made',
    );
    return groups.length > 0
      ? ` Listed process groups that make ${classWords(materialClass)} parts: ${groups.join(', ')}.`
      : '';
  };
  if (
    stated &&
    compatVerdict(rules, processGroup, stated.material.materialClass) === 'not_made'
  ) {
    return (
      `The drawing states "${stated.written}", which is ${stated.material.type}. ${whyNotMade(rules, processGroup, stated.material)}${instead(stated.material.materialClass)} ` +
      'When the person asked for a process that is not listed, name the nearest of these and say how it differs.'
    );
  }
  if (
    grade.materialClass &&
    compatVerdict(rules, processGroup, grade.materialClass) === 'not_made'
  ) {
    return (
      `${whyNotMade(rules, processGroup, { type: `"${grade.name}"`, materialClass: grade.materialClass, by: 'name' })}${instead(grade.materialClass)} ` +
      `Choose one of them, or a grade ${processGroup} can make.`
    );
  }
  return null;
}
