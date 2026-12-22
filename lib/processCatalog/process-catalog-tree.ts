import { z } from 'zod';

import type { ProcessCalculatorMapping } from '@/lib/api/hooks/useProcessCalculatorMappings';

export interface ProcessCatalogNode {
  id: string;
  label: string;
  level: 'group' | 'route' | 'operation';
  machineClass: string | null;
  mappingId: string | null;
  isActive: boolean | null;
  children: ProcessCatalogNode[];
}

export interface ProcessCatalogTreeOptions {
  includeInactive?: boolean;
}

const mappingSchema = z.object({
  id: z.string(),
  processGroup: z.string(),
  processRoute: z.string(),
  operation: z.string(),
  machineClass: z.string().optional(),
  isActive: z.boolean(),
});

export class ProcessCatalogValidationError extends Error {
  constructor(
    message: string,
    public readonly issues: z.ZodIssue[],
  ) {
    super(message);
    this.name = 'ProcessCatalogValidationError';
  }
}

export function adaptMappingsToProcessCatalogTree(
  mappings: ProcessCalculatorMapping[],
  options: ProcessCatalogTreeOptions = {},
): ProcessCatalogNode[] {
  const parsed = z.array(mappingSchema).safeParse(mappings);
  if (!parsed.success) {
    throw new ProcessCatalogValidationError(
      `adaptMappingsToProcessCatalogTree: received a malformed mappings result (${String(parsed.error.issues.length)} issue(s))`,
      parsed.error.issues,
    );
  }

  const groups = new Map<string, Map<string, Map<string, ProcessCalculatorMapping>>>();
  for (const m of mappings) {
    if (!m.isActive && !options.includeInactive) continue;
    let routes = groups.get(m.processGroup);
    if (!routes) {
      routes = new Map();
      groups.set(m.processGroup, routes);
    }
    let operations = routes.get(m.processRoute);
    if (!operations) {
      operations = new Map();
      routes.set(m.processRoute, operations);
    }
    if (!operations.has(m.operation)) operations.set(m.operation, m);
  }

  const tree: ProcessCatalogNode[] = [];
  for (const [groupLabel, routes] of groups) {
    const routeNodes: ProcessCatalogNode[] = [];
    for (const [routeLabel, operations] of routes) {
      const opNodes: ProcessCatalogNode[] = [];
      for (const [opLabel, mapping] of operations) {
        opNodes.push({
          id: `${groupLabel}::${routeLabel}::${opLabel}`,
          label: opLabel,
          level: 'operation',
          machineClass: mapping.machineClass ?? null,
          mappingId: mapping.id,
          isActive: mapping.isActive,
          children: [],
        });
      }
      routeNodes.push({
        id: `${groupLabel}::${routeLabel}`,
        label: routeLabel,
        level: 'route',
        machineClass: null,
        mappingId: null,
        isActive: null,
        children: opNodes,
      });
    }
    tree.push({
      id: groupLabel,
      label: groupLabel,
      level: 'group',
      machineClass: null,
      mappingId: null,
      isActive: null,
      children: routeNodes,
    });
  }
  return tree;
}
