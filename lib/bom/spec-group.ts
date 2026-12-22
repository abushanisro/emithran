export const SPEC_GROUP = 'specification_group';

export const specGroupId = (parentId: string): string => `specs:${parentId}`;

export const isSpecGroupId = (id: string): boolean => id.startsWith('specs:');

interface TreeLike<T> {
  id: string;
  itemType: string;
  children: T[];
}

export function foldSpecifications<T extends TreeLike<T>>(
  nodes: readonly T[],
  group: (parent: T, specs: T[]) => T,
): T[] {
  return nodes.map((node) => {
    const children = foldSpecifications(node.children, group);
    const specs = children.filter((c) => c.itemType === 'specification');
    if (specs.length === 0) return { ...node, children };
    return {
      ...node,
      children: [
        ...children.filter((c) => c.itemType !== 'specification'),
        group(node, specs),
      ],
    };
  });
}

export function withSpecificationsCounted<
  T extends { itemType: string; children?: T[] | undefined },
>(nodes: readonly T[]): (T & { specCount?: number })[] {
  return nodes.map((node) => {
    if (!node.children?.length) return node;
    const specCount = node.children.filter((c) => c.itemType === 'specification').length;
    const children = withSpecificationsCounted(
      node.children.filter((c) => c.itemType !== 'specification'),
    );
    return specCount > 0 ? { ...node, children, specCount } : { ...node, children };
  });
}
