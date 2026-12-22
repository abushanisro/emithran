export interface ModelNode {
  file3dPath?: string | undefined;
  children?: readonly ModelNode[] | undefined;
}

export function modelPartsOf<P extends ModelNode>(node: ModelNode): P[] {
  if (node.file3dPath) return [];
  return (node.children ?? []).flatMap((child) =>
    child.file3dPath ? [child as P] : modelPartsOf<P>(child),
  );
}
