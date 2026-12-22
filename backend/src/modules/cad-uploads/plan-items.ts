import { BOMItemType } from '../bom-items/dto/bom-items.dto';

import type { AssemblyNode, AssemblyPart, AssemblyReport } from './assembly-report';

export interface PlannedItem {
  key: string;
  parentKey: string | null;
  name: string;
  itemType: BOMItemType;
  quantity: number;
  placements: number[][] | null;
  partNumber: string;
  ownFile: string | null;
  file: string;
  definition: string | null;
  measured: {
    volume: number;
    surfaceArea: number;
    maxLength: number;
    maxWidth: number;
    maxHeight: number;
  } | null;
}

export function packName(fileName: string): string {
  return (
    fileName
      .replace(/\.(zip|step|stp)$/i, '')
      .replace(/[\\/]/g, ' ')
      .trim() || 'Uploaded assembly'
  );
}

const topFolder = (file: string): string =>
  file.includes('/') ? file.split('/')[0] : '';

export function withPackRoot(report: AssemblyReport, fileName: string): AssemblyReport {
  if (report.assembly.length < 2) return report;
  const name = packName(fileName);
  const folders = new Map<string, AssemblyNode[]>();
  for (const node of report.assembly)
    folders.set(topFolder(node.file), [
      ...(folders.get(topFolder(node.file)) ?? []),
      node,
    ]);
  const inFolders = folders.size > 1 && !folders.has('');
  const children: AssemblyNode[] = inFolders
    ? [...folders].map(([folder, nodes]) => ({
        definition: `folder:${folder}`,
        name: folder,
        kind: 'assembly',
        quantity: 1,
        file: '',
        children: nodes,
      }))
    : report.assembly;
  const root: AssemblyNode = {
    definition: `pack:${name}`,
    name,
    kind: 'assembly',
    quantity: 1,
    file: '',
    children,
  };
  return { ...report, assembly: [root] };
}

const fileStem = (file: string): string =>
  (file.split(/[\\/]/).pop() ?? '').replace(/\.(step|stp)$/i, '');

function unwrapFileAssemblies(node: AssemblyNode): AssemblyNode {
  const children = node.children.map(unwrapFileAssemblies);
  const only = children.length === 1 ? children[0] : undefined;
  if (
    node.kind !== 'part' &&
    only?.kind === 'part' &&
    only.quantity === 1 &&
    node.name === fileStem(node.file)
  )
    return {
      ...only,
      quantity: node.quantity,
      ...((node.placements ?? only.placements)
        ? { placements: node.placements ?? only.placements }
        : {}),
    };
  return { ...node, children };
}

export function planItems(report: AssemblyReport, uploadTag: string): PlannedItem[] {
  const partById = new Map(report.parts.map((p) => [p.id, p]));
  const tree = report.assembly.map(unwrapFileAssemblies);
  const assemblyFiles = new Set<string>();
  const collect = (nodes: AssemblyNode[]): void =>
    nodes.forEach((n) => {
      if (n.kind !== 'part') assemblyFiles.add(n.file);
      collect(n.children);
    });
  collect(tree);
  const ownFiles = new Map<string, string>();
  const partsPerFile = new Map<string, number>();
  const claim = (nodes: AssemblyNode[]): void =>
    nodes.forEach((n) => {
      if (n.kind === 'part' && !assemblyFiles.has(n.file)) {
        ownFiles.set(n.definition, n.file);
        partsPerFile.set(n.file, (partsPerFile.get(n.file) ?? 0) + 1);
      }
      claim(n.children);
    });
  claim(tree);
  const items: PlannedItem[] = [];
  const walk = (node: AssemblyNode, key: string, parentKey: string | null) => {
    const ownFile = node.kind === 'part' ? (ownFiles.get(node.definition) ?? null) : null;
    const name =
      ownFile && partsPerFile.get(ownFile) === 1
        ? fileStem(ownFile) || node.name
        : node.name;
    items.push({
      key,
      parentKey,
      name,
      itemType: itemTypeOf(node, parentKey),
      quantity: node.quantity,
      placements: node.placements && node.placements.length > 0 ? node.placements : null,
      partNumber: `${slug(name)}-${uploadTag}-${items.length + 1}`,
      ownFile,
      file: node.file,
      definition: node.kind === 'part' ? node.definition : null,
      measured: node.kind === 'part' ? measured(partById.get(node.definition)) : null,
    });
    node.children.forEach((child, i) => walk(child, `${key}.${i}`, key));
  };
  tree.forEach((root, i) => walk(root, String(i), null));
  return items;
}

function itemTypeOf(node: AssemblyNode, parentKey: string | null): BOMItemType {
  if (node.kind === 'part') return BOMItemType.CHILD_PART;
  if (node.kind === 'specification') return BOMItemType.SPECIFICATION;
  return parentKey === null ? BOMItemType.ASSEMBLY : BOMItemType.SUB_ASSEMBLY;
}

function measured(part: AssemblyPart | undefined): PlannedItem['measured'] {
  if (
    !part ||
    part.volume_mm3 === null ||
    part.surface_area_mm2 === null ||
    part.bounding_box === null
  )
    return null;
  const { length, width, height } = part.bounding_box;
  return {
    volume: part.volume_mm3,
    surfaceArea: part.surface_area_mm2,
    maxLength: length,
    maxWidth: width,
    maxHeight: height,
  };
}

function slug(name: string): string {
  const s = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  return s || 'PART';
}
