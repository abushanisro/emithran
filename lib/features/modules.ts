export const OPTIONAL_MODULES = [
  'benchmarks',
  'vave',
  'vendors',
  'supplier-evaluation',
  'supplier-nomination',
  'production-planning',
  'quality-control',
  'project-reports',
  'database-viewer',
  'calculators',
] as const;
export type OptionalModule = (typeof OPTIONAL_MODULES)[number];

const TOP_LEVEL_PAGES: Record<string, OptionalModule> = {
  benchmarks: 'benchmarks',
  vave: 'vave',
  vendors: 'vendors',
  calculators: 'calculators',
  'supplier-evaluation': 'supplier-evaluation',
  'supplier-nominations': 'supplier-nomination',
  'production-planning': 'production-planning',
  'database-viewer': 'database-viewer',
};

const PROJECT_PAGES: Record<string, OptionalModule> = {
  'supplier-evaluation': 'supplier-evaluation',
  rfq: 'supplier-evaluation',
  'supplier-nomination': 'supplier-nomination',
  'production-planning': 'production-planning',
  'quality-control': 'quality-control',
  reports: 'project-reports',
};

const OWN_API_ROUTES: Record<string, OptionalModule> = {
  'extract-inspection-table': 'quality-control',
};

export function parseDisabledModules(
  raw: string | undefined,
): ReadonlySet<OptionalModule> {
  const names = (raw ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  const unknown = names.filter(
    (n) => !(OPTIONAL_MODULES as readonly string[]).includes(n),
  );
  if (unknown.length > 0)
    throw new Error(
      `NEXT_PUBLIC_DISABLED_MODULES names unknown modules: ${unknown.join(', ')}`,
    );
  return new Set(names as OptionalModule[]);
}

const disabled = parseDisabledModules(process.env.NEXT_PUBLIC_DISABLED_MODULES);

export function isModuleEnabled(
  module: OptionalModule,
  off: ReadonlySet<OptionalModule> = disabled,
): boolean {
  return !off.has(module);
}

export function disabledModuleOfPath(
  pathname: string,
  off: ReadonlySet<OptionalModule> = disabled,
): OptionalModule | null {
  if (off.size === 0) return null;
  const [first, second, third] = pathname.split('/').filter(Boolean);
  const owner =
    first === 'projects'
      ? third
        ? PROJECT_PAGES[third]
        : undefined
      : first === 'api'
        ? second
          ? OWN_API_ROUTES[second]
          : undefined
        : first
          ? TOP_LEVEL_PAGES[first]
          : undefined;
  return owner && off.has(owner) ? owner : null;
}

export const SCOPED_PROCESS_GROUPS: readonly string[] = (
  process.env.NEXT_PUBLIC_PROCESS_GROUPS ?? ''
)
  .split(',')
  .map((g) => g.trim())
  .filter(Boolean);

export function isProcessGroupInScope(
  group: string | null | undefined,
  scope: readonly string[] = SCOPED_PROCESS_GROUPS,
): boolean {
  return scope.length === 0 || (group != null && scope.includes(group));
}
