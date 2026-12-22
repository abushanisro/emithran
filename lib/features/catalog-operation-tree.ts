export interface CatalogOperationInput {
  operationCategory: string | null;
  featureType: string | null;
  raw: string;
}

export interface CatalogOperationNode {
  operation: string | null;
  featureType: string | null;
  children: CatalogOperationNode[];
}

export function catalogOperationPath(
  op: CatalogOperationInput,
): Array<{ operation: string | null; featureType: string | null }> {
  const segments = op.raw.split(':');
  const first = segments.findIndex((s) => s.includes('//'));
  if (first < 0)
    return [{ operation: op.operationCategory, featureType: op.featureType }];
  return segments.slice(first).map((s) => {
    const [o, f] = s.split('//');
    return { operation: o?.trim() || null, featureType: f?.trim() || null };
  });
}

const keyOf = (n: { operation: string | null; featureType: string | null }) =>
  `${n.operation ?? ''}//${n.featureType ?? ''}`;
const byLabel = (a: CatalogOperationNode, b: CatalogOperationNode) =>
  (a.operation ?? '').localeCompare(b.operation ?? '') ||
  (a.featureType ?? '').localeCompare(b.featureType ?? '');

export function catalogOperationTree(
  ops: readonly CatalogOperationInput[],
): CatalogOperationNode[] {
  const root: CatalogOperationNode = { operation: null, featureType: null, children: [] };
  for (const op of ops) {
    let parent = root;
    for (const seg of catalogOperationPath(op)) {
      let node = parent.children.find((c) => keyOf(c) === keyOf(seg));
      if (!node) {
        node = { ...seg, children: [] };
        parent.children.push(node);
      }
      parent = node;
    }
  }
  const sort = (nodes: CatalogOperationNode[]) => {
    nodes.sort(byLabel);
    nodes.forEach((n) => sort(n.children));
  };
  sort(root.children);
  return root.children;
}
