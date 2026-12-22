import type { PlannedItem } from './plan-items';

export type PairedBy = 'same_name' | 'name_words' | 'only_model';

export interface DrawingTarget {
  file: string | null;
  definition: string | null;
  name: string;
}

export type DrawingPairing =
  | { path: string; paired: true; target: DrawingTarget; by: PairedBy }
  | { path: string; paired: false; reason: string };

export type PairableItem = Pick<
  PlannedItem,
  'key' | 'parentKey' | 'name' | 'file' | 'definition' | 'quantity' | 'measured'
> & { sameAs?: readonly string[] };

export interface PairedAmong {
  beside: boolean;
  sameName: string;
  parts: string;
  none: string;
}
export const IN_PACK: PairedAmong = {
  beside: true,
  sameName: 'model files of the pack',
  parts: 'parts of the pack',
  none: 'no part or model file of the pack shares its name',
};
export const IN_BOM: PairedAmong = {
  beside: false,
  sameName: 'parts of the BOM',
  parts: 'parts of the BOM',
  none: 'no part of the BOM shares its name',
};

export interface BomPart {
  id: string;
  parentId: string | null;
  name: string;
  partNumber: string | null;
  quantity: number;
  modelFile: string | null;
  modelPath: string | null;
}

export function linesOfBom(parts: readonly BomPart[]): PairableItem[] {
  const known = new Set(parts.map((part) => part.id));
  const firstWith = new Map<string, string>();
  for (const part of parts)
    if (part.modelPath !== null && !firstWith.has(part.modelPath))
      firstWith.set(part.modelPath, part.id);
  return parts.map((part) => ({
    key: part.id,
    parentKey: part.parentId !== null && known.has(part.parentId) ? part.parentId : null,
    name: part.name,
    file: part.modelFile ?? '',
    definition:
      (part.modelPath === null ? undefined : firstWith.get(part.modelPath)) ?? part.id,
    quantity: part.quantity,
    measured: null,
    sameAs: [part.name, ...(part.partNumber ? [part.partNumber] : [])],
  }));
}

export const MAIN_PART_SHARE = 0.9;

function mainPartOf(
  opening: PairableItem,
  items: readonly PairableItem[],
  byKey: ReadonlyMap<string, PairableItem>,
): string | null {
  const held = new Map<string, number>();
  let all = 0;
  for (const item of items) {
    if (item.file !== opening.file || !item.definition) continue;
    if (!item.measured) return null;
    let count = item.quantity;
    for (
      let up = item.parentKey === null ? undefined : byKey.get(item.parentKey);
      up && up.key !== opening.key && up.file === opening.file;
      up = up.parentKey === null ? undefined : byKey.get(up.parentKey)
    )
      count *= up.quantity;
    const volume = item.measured.volume * count;
    held.set(item.definition, (held.get(item.definition) ?? 0) + volume);
    all += volume;
  }
  if (all <= 0) return null;
  for (const [definition, volume] of held)
    if (volume >= MAIN_PART_SHARE * all) return definition;
  return null;
}

interface Candidate {
  target: DrawingTarget;
  names: string[][];
  file: string | null;
  sameAs: readonly string[];
}

const SHORT_REVISION = /^(?:r|rev|v)\d{1,3}$/;
const identifiers = (words: readonly string[]): string[] =>
  words.filter((word) => /\d/.test(word) && !SHORT_REVISION.test(word));
function ofAnotherPart(
  drawingWords: readonly string[],
  names: readonly (readonly string[])[],
): string | null {
  const theirs = new Set(names.flat());
  const mine = new Set(drawingWords);
  const extra = identifiers(drawingWords).filter((word) => !theirs.has(word));
  const lacked = identifiers([...theirs]).filter((word) => !mine.has(word));
  return extra.length > 0 && lacked.length > 0 ? extra[0]! : null;
}

const folderOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
const stemOf = (path: string): string =>
  path.slice(path.lastIndexOf('/') + 1).replace(/\.[A-Za-z0-9_]{1,5}$/, '');
const rawKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '');

const PAPER =
  /\b(?:rev|revision)\s*(?:\d{1,3}|[a-z]\d{0,2})\b|\b(?:issue|iss|ver|version)\s*\d{1,3}\b|\b(?:sheet|sht|page|pg)\s*\d{1,3}(?:\s*of\s*\d{1,3})?\b|\(\d+\)/g;
const KIND_WORDS = new Set([
  'drawing',
  'drawings',
  'drg',
  'drw',
  'dwg',
  'draft',
  'print',
  'pdf',
  '2d',
  '3d',
  'model',
  'step',
  'stp',
  'cad',
  'final',
  'copy',
  'of',
  'the',
  'and',
  'for',
]);

export function partWords(name: string): string[] {
  const spaced = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9()]+/g, ' ');
  const words = spaced
    .replace(PAPER, ' ')
    .replace(/[()]/g, ' ')
    .split(' ')
    .filter((word) => word !== '' && !KIND_WORDS.has(word));
  const named = words.some((word) => /\d/.test(word) && !SHORT_REVISION.test(word));
  return [...new Set(named ? words.filter((word) => !SHORT_REVISION.test(word)) : words)];
}

const telling = (words: readonly string[]): boolean =>
  words.some((word) => word.length >= 4 || (word.length === 3 && /[a-z]/.test(word)));

function better(a: string, b: string): boolean {
  const pdf = (path: string): number => (/\.pdf$/i.test(path) ? 0 : 1);
  return (
    pdf(a) - pdf(b) < 0 ||
    (pdf(a) === pdf(b) && (a.length < b.length || (a.length === b.length && a < b)))
  );
}

const listed = (names: readonly string[]): string =>
  names.length > 3
    ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
    : names.join(', ');
const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const RULE_ORDER: Record<PairedBy, number> = {
  same_name: 0,
  name_words: 1,
  only_model: 2,
};

export function pairDrawings(
  drawings: readonly string[],
  items: readonly PairableItem[],
  among: PairedAmong = IN_PACK,
): DrawingPairing[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const openings = new Map<string, PairableItem[]>();
  for (const item of items) {
    if (item.file === '') continue;
    const parent = item.parentKey === null ? undefined : byKey.get(item.parentKey);
    const lines = openings.get(item.file) ?? [];
    if (parent?.file !== item.file) lines.push(item);
    openings.set(item.file, lines);
  }
  const candidates: Candidate[] = [];
  const fileCandidate = new Map<string, number>();
  const lineOfFile = new Set<string>();
  for (const [file, lines] of openings) {
    const line = lines.length === 1 ? lines[0] : undefined;
    if (!line) continue;
    lineOfFile.add(line.key);
    fileCandidate.set(file, candidates.length);
    const definition = line.definition ?? mainPartOf(line, items, byKey);
    const sameAs = line.sameAs ?? [];
    candidates.push({
      target: { file, definition, name: line.name },
      names: [partWords(stemOf(file)), partWords(line.name), ...sameAs.map(partWords)],
      file,
      sameAs,
    });
  }
  const lineParts = new Set(
    items.flatMap((item) =>
      lineOfFile.has(item.key) && item.definition ? [item.definition] : [],
    ),
  );
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.definition || lineParts.has(item.definition) || seen.has(item.definition))
      continue;
    seen.add(item.definition);
    const sameAs = item.sameAs ?? [];
    candidates.push({
      target: { file: null, definition: item.definition, name: item.name },
      names: [partWords(item.name), ...sameAs.map(partWords)],
      file: null,
      sameAs,
    });
  }

  const sameName = new Map<string, number[]>();
  const add = (key: string, candidate: number): void => {
    const under = sameName.get(key) ?? [];
    if (!under.includes(candidate)) sameName.set(key, [...under, candidate]);
  };
  const holding = new Map<string, Set<number>>();
  candidates.forEach((candidate, index) => {
    if (candidate.file !== null) {
      const stem = stemOf(candidate.file),
        folder = folderOf(candidate.file);
      for (const [kind, key] of [
        ['raw', rawKey(stem)],
        ['words', partWords(stem).join(' ')],
      ] as const) {
        if (key === '') continue;
        add(`${kind}\u0000in\u0000${folder}\u0000${key}`, index);
        add(`${kind}\u0000pack\u0000${key}`, index);
      }
    }
    for (const name of candidate.sameAs) {
      for (const [kind, key] of [
        ['raw', rawKey(name)],
        ['words', partWords(name).join(' ')],
      ] as const)
        if (key !== '') add(`${kind}\u0000pack\u0000${key}`, index);
    }
    for (const word of new Set(candidate.names.flat()))
      holding.set(word, (holding.get(word) ?? new Set<number>()).add(index));
  });

  type Found = { candidate: number; by: PairedBy } | { reason: string } | null;
  const named = (indexes: readonly number[]): string =>
    listed(indexes.map((index) => candidates[index]?.target.name ?? ''));
  const find = (path: string): Found => {
    const stem = stemOf(path),
      folder = folderOf(path);
    for (const [kind, key] of [
      ['raw', rawKey(stem)],
      ['words', partWords(stem).join(' ')],
    ] as const) {
      if (key === '') continue;
      for (const where of among.beside ? [`in\u0000${folder}`, 'pack'] : ['pack']) {
        const files = sameName.get(`${kind}\u0000${where}\u0000${key}`) ?? [];
        if (files.length === 1) return { candidate: files[0], by: 'same_name' };
        if (files.length > 1)
          return {
            reason: `${files.length} ${among.sameName} have its name (${named(files)}), so it was not given to one of them`,
          };
      }
    }
    const words = partWords(stem);
    const mine = new Set(words);
    const touched = new Set<number>();
    for (const word of words)
      for (const index of holding.get(word) ?? []) touched.add(index);
    let most = 0;
    let best: number[] = [];
    for (const index of [...touched].sort((a, b) => a - b)) {
      const candidate = candidates[index];
      let strength = 0;
      for (const name of candidate.names)
        if (
          name.length > strength &&
          telling(name) &&
          name.every((word) => mine.has(word))
        )
          strength = name.length;
      const all = new Set(candidate.names.flat());
      if (
        words.length > strength &&
        telling(words) &&
        words.every((word) => all.has(word))
      )
        strength = words.length;
      if (strength === 0) continue;
      if (strength > most) {
        most = strength;
        best = [index];
      } else if (strength === most) best.push(index);
    }
    if (best.length === 1) return { candidate: best[0], by: 'name_words' };
    if (best.length > 1)
      return {
        reason: `its name fits ${best.length} ${among.parts} equally (${named(best)}), so it was not given to one of them`,
      };
    return null;
  };

  const found = new Map<string, Found>();
  for (const path of drawings) found.set(path, find(path));

  const modelFiles = [...openings.keys()];
  const mute = drawings.filter((path) => found.get(path) === null);
  const alone = <T>(list: readonly T[]): T | undefined =>
    list.length === 1 ? list[0] : undefined;
  for (const path of mute) {
    const folder = folderOf(path);
    const besideIt = among.beside
      ? alone(modelFiles.filter((file) => folderOf(file) === folder))
      : undefined;
    const model =
      besideIt !== undefined &&
      alone(mute.filter((other) => folderOf(other) === folder)) === path
        ? besideIt
        : alone(mute) === path
          ? alone(modelFiles)
          : undefined;
    const candidate = model === undefined ? undefined : fileCandidate.get(model);
    if (candidate === undefined) continue;
    const other = ofAnotherPart(
      partWords(stemOf(path)),
      candidates[candidate]?.names ?? [],
    );
    if (other !== null) {
      found.set(path, {
        reason: `its number (${other}) is not the number of ${candidates[candidate]?.target.name ?? 'the part'}, the only part there is`,
      });
      continue;
    }
    found.set(path, { candidate, by: 'only_model' });
  }

  const kept = new Map<number, { path: string; by: PairedBy }>();
  for (const path of drawings) {
    const hit = found.get(path);
    if (!hit || !('candidate' in hit)) continue;
    const holder = kept.get(hit.candidate);
    if (
      !holder ||
      RULE_ORDER[hit.by] < RULE_ORDER[holder.by] ||
      (hit.by === holder.by && better(path, holder.path))
    )
      kept.set(hit.candidate, { path, by: hit.by });
  }

  return drawings.map((path): DrawingPairing => {
    const hit = found.get(path);
    if (!hit) return { path, paired: false, reason: among.none };
    if ('reason' in hit) return { path, paired: false, reason: hit.reason };
    const candidate = candidates[hit.candidate],
      holder = kept.get(hit.candidate);
    if (holder && holder.path !== path)
      return {
        path,
        paired: false,
        reason: `${fileName(holder.path)} is the drawing kept with ${candidate.target.name}: a part keeps one drawing`,
      };
    return { path, paired: true, target: candidate.target, by: hit.by };
  });
}

export function linesOf(
  target: DrawingTarget,
  items: readonly Pick<PairableItem, 'key' | 'file' | 'definition'>[],
): string[] {
  const lines: string[] = [];
  const opening =
    target.file === null ? undefined : items.find((item) => item.file === target.file);
  if (opening) lines.push(opening.key);
  if (target.definition !== null)
    for (const item of items)
      if (item.definition === target.definition && item.key !== opening?.key)
        lines.push(item.key);
  return lines;
}
