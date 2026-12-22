export interface TreeRow<T> {
  node: T;
  depth: number;
  guides: boolean[];
  isLast: boolean;
  path: T[];
}

export function visibleTreeRows<T extends { id: string; children: T[] }>(
  nodes: readonly T[],
  expanded: ReadonlySet<string>,
  depth = 0,
  guides: boolean[] = [],
  path: T[] = [],
): TreeRow<T>[] {
  return nodes.flatMap((node, i) => {
    const isLast = i === nodes.length - 1;
    const row: TreeRow<T> = { node, depth, guides, isLast, path };
    if (!expanded.has(node.id) || node.children.length === 0) return [row];
    return [
      row,
      ...visibleTreeRows(
        node.children,
        expanded,
        depth + 1,
        depth === 0 ? [] : [...guides, !isLast],
        [...path, node],
      ),
    ];
  });
}

export interface FilteredTree<T> {
  nodes: T[];
  matches: Set<string>;
  expand: Set<string>;
}

export function filterTree<T extends { id: string; children: T[] }>(
  nodes: readonly T[],
  matches: (node: T) => boolean,
): FilteredTree<T> {
  const found = new Set<string>();
  const expand = new Set<string>();
  const walk = (list: readonly T[]): T[] =>
    list.flatMap((node) => {
      if (matches(node)) {
        found.add(node.id);
        if (walk(node.children).length) expand.add(node.id);
        return [node];
      }
      const kept = walk(node.children);
      if (!kept.length) return [];
      expand.add(node.id);
      return [{ ...node, children: kept }];
    });
  return { nodes: walk(nodes), matches: found, expand };
}

export function matchesQuery(
  query: string,
  ...fields: (string | null | undefined)[]
): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
}

export function highlightParts(text: string, query: string): [string, boolean][] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || !text) return [[text, false]];
  const lower = text.toLowerCase();
  const marked = new Array<boolean>(text.length).fill(false);
  for (const w of words) {
    for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + 1))
      marked.fill(true, i, i + w.length);
  }
  const out: [string, boolean][] = [];
  for (let i = 0; i < text.length; i++) {
    const hit = marked[i] === true;
    const last = out.at(-1);
    if (last?.[1] === hit) last[0] += text.charAt(i);
    else out.push([text.charAt(i), hit]);
  }
  return out;
}
