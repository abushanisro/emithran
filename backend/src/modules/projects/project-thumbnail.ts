export interface DrawnItem {
  id: string;
  projectId: string;
  itemType: string;
  createdAt: string;
}

const RANK: Record<string, number> = { assembly: 0, sub_assembly: 1, child_part: 2 };

export function pickThumbnailItems(items: readonly DrawnItem[]): Map<string, string> {
  const rankOf = (item: DrawnItem) => RANK[item.itemType] ?? 3;
  const best = new Map<string, DrawnItem>();
  for (const item of items) {
    const current = best.get(item.projectId);
    const better =
      !current ||
      rankOf(item) < rankOf(current) ||
      (rankOf(item) === rankOf(current) &&
        (item.createdAt < current.createdAt ||
          (item.createdAt === current.createdAt && item.id < current.id)));
    if (better) best.set(item.projectId, item);
  }
  return new Map([...best].map(([projectId, item]) => [projectId, item.id]));
}
