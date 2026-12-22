export interface DropItem {
  id: string;
  name: string;
  itemType: string;
  parentItemId?: string | null;
  bomLevel?: string | null;
}

export type DropIntent =
  | { kind: 'none'; label: string }
  | { kind: 'invalid'; label: string }
  | { kind: 'reorder'; label: string }
  | { kind: 'swap'; label: string }
  | { kind: 'into'; label: string; parentId: string; bomLevel: string };

const TYPE_NAME: Readonly<Record<string, string>> = {
  assembly: 'an assembly',
  sub_assembly: 'a sub-assembly',
  child_part: 'a child part',
  specification: 'a specification',
};
const typeName = (t: string) => TYPE_NAME[t] ?? t.replace(/_/g, ' ');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const isRoot = (i: DropItem) => !i.parentItemId?.trim();

function isUnder(items: readonly DropItem[], id: string, ancestorId: string): boolean {
  const byId = new Map(items.map((i) => [i.id, i]));
  const seen = new Set<string>();
  for (
    let cur = byId.get(id)?.parentItemId ?? null;
    cur && !seen.has(cur);
    cur = byId.get(cur)?.parentItemId ?? null
  ) {
    if (cur === ancestorId) return true;
    seen.add(cur);
  }
  return false;
}

export function dropIntent(
  dragged: DropItem,
  target: DropItem,
  items: readonly DropItem[],
): DropIntent {
  if (dragged.id === target.id) return { kind: 'none', label: '' };
  if (isUnder(items, target.id, dragged.id))
    return {
      kind: 'invalid',
      label: `“${dragged.name}” can't go into its own sub-components`,
    };
  if (
    (dragged.parentItemId ?? null) === (target.parentItemId ?? null) &&
    dragged.itemType === target.itemType
  ) {
    return { kind: 'reorder', label: `Move before “${target.name}”` };
  }
  if (
    dragged.itemType === 'assembly' &&
    target.itemType === 'assembly' &&
    isRoot(dragged) &&
    isRoot(target)
  ) {
    return { kind: 'swap', label: `Swap with “${target.name}”` };
  }
  const intoAllowed =
    ((dragged.itemType === 'child_part' || dragged.itemType === 'specification') &&
      (target.itemType === 'sub_assembly' || target.itemType === 'assembly')) ||
    (dragged.itemType === 'sub_assembly' && target.itemType === 'assembly');
  if (!intoAllowed)
    return {
      kind: 'invalid',
      label: `${cap(typeName(dragged.itemType))} can't go into ${typeName(target.itemType)}`,
    };
  const bomLevel =
    target.itemType === 'assembly' && dragged.itemType === 'sub_assembly' ? 'L1' : 'L2';
  if (dragged.parentItemId === target.id && dragged.bomLevel === bomLevel)
    return { kind: 'none', label: `Already in “${target.name}”` };
  return {
    kind: 'into',
    label: `Move into “${target.name}”`,
    parentId: target.id,
    bomLevel,
  };
}
