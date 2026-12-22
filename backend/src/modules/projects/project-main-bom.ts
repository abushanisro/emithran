export interface BomSummary {
  id: string;
  projectId: string;
  itemCount: number;
  hasAssembly: boolean;
  createdAt: string;
}

export function pickMainBoms(boms: readonly BomSummary[]): Map<string, string> {
  const better = (a: BomSummary, b: BomSummary): boolean => {
    if (a.hasAssembly !== b.hasAssembly) return a.hasAssembly;
    if (a.itemCount !== b.itemCount) return a.itemCount > b.itemCount;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt;
    return a.id < b.id;
  };
  const best = new Map<string, BomSummary>();
  for (const bom of boms) {
    const current = best.get(bom.projectId);
    if (!current || better(bom, current)) best.set(bom.projectId, bom);
  }
  return new Map([...best].map(([projectId, bom]) => [projectId, bom.id]));
}
