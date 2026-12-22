export type SelectionState = 'none' | 'some' | 'all';

export function selectionState(
  shownIds: readonly string[],
  selected: ReadonlySet<string>,
): SelectionState {
  const count = shownIds.filter((id) => selected.has(id)).length;
  return count === 0 ? 'none' : count === shownIds.length ? 'all' : 'some';
}

export function toggleOne(id: string, selected: ReadonlySet<string>): Set<string> {
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  return next;
}

export function toggleAll(
  shownIds: readonly string[],
  selected: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selected);
  const all = selectionState(shownIds, selected) === 'all';
  for (const id of shownIds) {
    if (all) next.delete(id);
    else next.add(id);
  }
  return next;
}

export function deletionOrder<T extends { id: string; parentItemId?: string | null }>(
  items: readonly T[],
  selected: ReadonlySet<string>,
): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const depthOf = (item: T): number => {
    let depth = 0;
    const seen = new Set([item.id]);
    for (
      let parent = byId.get(item.parentItemId?.trim() ?? '');
      parent && !seen.has(parent.id);
      parent = byId.get(parent.parentItemId?.trim() ?? '')
    ) {
      seen.add(parent.id);
      depth++;
    }
    return depth;
  };
  return items
    .filter((item) => selected.has(item.id))
    .map((item, index) => ({ item, index, depth: depthOf(item) }))
    .sort((a, b) => b.depth - a.depth || a.index - b.index)
    .map((entry) => entry.item);
}

export function namesInWords(names: readonly string[], shown = 3): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= shown)
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
  return `${names.slice(0, shown - 1).join(', ')} and ${names.length - (shown - 1)} more`;
}
