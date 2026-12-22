export interface CatalogueRow {
  processGroup: string;
  process: string;
  active: boolean;
}

export interface CatalogueEntry {
  processGroup: string;
  process: string;
  modelled: boolean;
}

export interface CatalogueSearch {
  processes: CatalogueEntry[];
  total: number;
  unmatched: string[];
  note?: string;
}

const NO_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'for',
  'and',
  'or',
  'in',
  'on',
  'to',
  'by',
  'with',
  'process',
  'processes',
]);
const SPELLINGS: readonly (readonly [RegExp, string])[] = [
  [/mould/g, 'mold'],
  [/aluminium/g, 'aluminum'],
  [/colour/g, 'color'],
  [/fibre/g, 'fiber'],
];

export function plainWords(text: string): string {
  let plain = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  for (const [from, to] of SPELLINGS) plain = plain.replace(from, to);
  return plain;
}

export function searchWords(search: string): string[] {
  return [
    ...new Set(
      plainWords(search)
        .split(' ')
        .filter((word) => word !== '' && !NO_WORDS.has(word)),
    ),
  ];
}

export function catalogueEntries(rows: readonly CatalogueRow[]): CatalogueEntry[] {
  const entries = new Map<string, CatalogueEntry>();
  for (const row of rows) {
    const processGroup = row.processGroup.trim(),
      process = row.process.trim();
    if (!processGroup || !process) continue;
    const key = `${processGroup}\u0000${process}`;
    const entry = entries.get(key);
    if (entry) entry.modelled ||= row.active;
    else entries.set(key, { processGroup, process, modelled: row.active });
  }
  return [...entries.values()];
}

const groupsOf = (entries: readonly CatalogueEntry[]): string[] => [
  ...new Set(entries.map((entry) => entry.processGroup)),
];
const some = (names: readonly string[], most: number): string =>
  names.length > most
    ? `${names.slice(0, most).join(', ')} and ${names.length - most} more`
    : names.join(', ');

export function searchCatalogue(
  entries: readonly CatalogueEntry[],
  search: string,
  options: { processGroup?: string; limit: number },
): CatalogueSearch {
  const group = options.processGroup?.trim().toLowerCase();
  const within = group
    ? entries.filter((entry) => entry.processGroup.toLowerCase() === group)
    : entries;
  if (group && within.length === 0) {
    return {
      processes: [],
      total: 0,
      unmatched: [],
      note: `There is no process group named "${options.processGroup?.trim() ?? ''}". The catalogue's groups: ${groupsOf(entries).join(', ')}.`,
    };
  }
  const words = searchWords(search);
  if (words.length === 0)
    return {
      processes: within.slice(0, options.limit),
      total: within.length,
      unmatched: [],
    };

  const scored = within.map((entry, order) => {
    const process = plainWords(entry.process),
      ofGroup = plainWords(entry.processGroup);
    const inProcess = words.filter((word) => process.includes(word)).length;
    const held = words.filter(
      (word) => process.includes(word) || ofGroup.includes(word),
    ).length;
    return { entry, order, held, inProcess };
  });
  const byWord = new Map(
    words.map((word) => [
      word,
      within.filter((entry) =>
        plainWords(`${entry.processGroup} ${entry.process}`).includes(word),
      ),
    ]),
  );
  const unmatched = words.filter((word) => (byWord.get(word) ?? []).length === 0);

  const best = (a: (typeof scored)[number], b: (typeof scored)[number]): number =>
    b.held - a.held ||
    b.inProcess - a.inProcess ||
    Number(b.entry.modelled) - Number(a.entry.modelled) ||
    a.order - b.order;
  const all = scored.filter((score) => score.held === words.length).sort(best);
  if (all.length > 0)
    return {
      processes: all.slice(0, options.limit).map((score) => score.entry),
      total: all.length,
      unmatched,
    };

  const any = scored.filter((score) => score.held > 0).sort(best);
  const each = words.map((word) => {
    const found = byWord.get(word) ?? [];
    if (found.length === 0) return `"${word}" is in no process or group name`;
    const groups = groupsOf(found);
    return found.length <= 4
      ? `"${word}" is in ${found.map((entry) => `${entry.process} (${entry.processGroup})`).join(', ')}`
      : `"${word}" is in ${found.length} processes of ${groups.length === 1 ? `the group ${groups[0] ?? ''}` : `${groups.length} groups: ${some(groups, 6)}`}`;
  });
  const lead = `No process${group ? ` in ${within[0]?.processGroup ?? ''}` : ''} is named "${search.trim()}"`;
  return {
    processes: any.slice(0, options.limit).map((score) => score.entry),
    total: any.length,
    unmatched,
    note:
      words.length === 1
        ? `${lead}: ${each[0] ?? ''}.`
        : `${lead}: none holds ${words.length === 2 ? 'both words' : 'every word'}. ${each.join('; ')}.`,
  };
}
