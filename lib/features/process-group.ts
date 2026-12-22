import { SCOPED_PROCESS_GROUPS } from '@/lib/features/modules';

export const FAMILY_HINT_TO_PROCESS_GROUP: Record<string, string> = {
  sheet_metal: 'Sheet Metal',
  plastic_molded: 'Plastic Molding',
  milled: 'Machining',
  turned: 'Machining',
  mill_turn: 'Machining',
  die_cast: 'Die Casting',
  sand_cast: 'Sand Casting',
  investment_cast: 'Casting Investment',
  forged: 'Forging',
  powder_metal: 'Powder Metal',
  composite: 'Composites',
  two_model: '2-Model Machining',
  additive: 'Additive Manufacturing',
  bar_tube: 'Bar and Tube Fabrication',
  roto_blow: 'Roto & Blow Molding',
  assembly: 'Assembly',
  part_assembly: 'Part Assembly',
  pcb: 'PCB',
};

const NO_CAD_EXTRACTOR: ReadonlySet<string> = new Set(['assembly', 'part_assembly']);

const ROUTED_AS_COSTED: ReadonlySet<string> = new Set([...NO_CAD_EXTRACTOR, 'pcb']);

const MACHINING_ROUTE_GROUP = 'Machining';
const STOCK_MACHINING = 'Stock Machining';

export function asProcess<T extends string | null | undefined>(
  group: T,
): T | typeof STOCK_MACHINING {
  return group === MACHINING_ROUTE_GROUP ? STOCK_MACHINING : group;
}

export function familyToProcessGroupLabel(
  family: string | null | undefined,
): string | null {
  return asProcess((family && FAMILY_HINT_TO_PROCESS_GROUP[family]) || null);
}

const ROUTES_AS_FAMILY: Readonly<Record<string, string>> = {
  'Sheet Metal - Hydroforming': 'hydroforming',
  'Sheet Metal Roll Forming': 'roll_forming',
};

export function routingFamilyOf(
  cadFamily: string | null | undefined,
  costedFamily: string | null | undefined,
  processGroup?: unknown,
): string | null {
  if (typeof processGroup === 'string' && processGroup in ROUTES_AS_FAMILY)
    return ROUTES_AS_FAMILY[processGroup] ?? null;
  return costedFamily && ROUTED_AS_COSTED.has(costedFamily)
    ? costedFamily
    : (cadFamily ?? null);
}

const MACHINING_FAMILIES: ReadonlySet<string> = new Set([
  'milled',
  'turned',
  'mill_turn',
]);

export const MACHINED_FAMILY_HINT = 'machined';

export function processGroupToFamilyHint(
  group: string | null | undefined,
): string | undefined {
  if (!group) return undefined;
  const own = Object.entries(FAMILY_HINT_TO_PROCESS_GROUP)
    .filter(([f, g]) => g === group && !NO_CAD_EXTRACTOR.has(f))
    .map(([f]) => f);
  const families = own.length > 0 ? own : (COSTED_AS_FAMILIES[group] ?? []);
  if (families.length > 1 && families.every((f) => MACHINING_FAMILIES.has(f)))
    return MACHINED_FAMILY_HINT;
  return families[0];
}

const COSTED_AS_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  'Sheet Metal - Hydroforming': ['sheet_metal'],
  'Sheet Metal Roll Forming': ['sheet_metal'],
  Casting: ['die_cast', 'sand_cast', 'investment_cast'],
  'Assembly Molding': ['plastic_molded'],
  'Assembly Plastic Molding': ['plastic_molded'],
  'Multi-Spindle Machining': ['turned'],
  'Rapid Prototyping': ['additive'],
  'Stock Machining': ['milled', 'turned', 'mill_turn'],
};

export function isCostedProcessGroup(group: string | null | undefined): boolean {
  return (
    !!group &&
    (Object.values(FAMILY_HINT_TO_PROCESS_GROUP).includes(group) ||
      group in COSTED_AS_FAMILIES)
  );
}

export function processGroupOptionLabel(group: string): string {
  return isCostedProcessGroup(group) ? group : `${group} (not costed yet)`;
}

export function isCastingFamily(family: string | null | undefined): boolean {
  return isCastingProcessGroup(familyToProcessGroupLabel(family));
}

export const PROCESS_GROUP_EXCLUDE = new Set([
  'Surface Treatment',
  'Heat Treatment',
  'Other Secondary Processes',
]);

export function isProcessGroupOffered(
  group: string,
  scope: readonly string[] = SCOPED_PROCESS_GROUPS,
): boolean {
  if (scope.length === 0) return true;
  const own = Object.entries(FAMILY_HINT_TO_PROCESS_GROUP)
    .filter(([, g]) => g === group)
    .map(([family]) => family);
  const families = own.length > 0 ? own : (COSTED_AS_FAMILIES[group] ?? []);
  return (
    families.length > 0 &&
    families.every((family) => scope.includes(FAMILY_HINT_TO_PROCESS_GROUP[family] ?? ''))
  );
}

export function processGroupOptionsFrom(
  mappings: { processGroup: string }[] | undefined,
  scope: readonly string[] = SCOPED_PROCESS_GROUPS,
): string[] {
  const groups = new Set<string>();
  for (const m of mappings ?? []) {
    if (
      !PROCESS_GROUP_EXCLUDE.has(m.processGroup) &&
      m.processGroup !== MACHINING_ROUTE_GROUP &&
      isProcessGroupOffered(m.processGroup, scope)
    )
      groups.add(m.processGroup);
  }
  return Array.from(groups).sort((a, b) => a.localeCompare(b));
}

export function isCastingProcessGroup(group: string | null | undefined): boolean {
  return !!group && /casting/i.test(group);
}

export function processesForMaterialGroups(
  materialGroups: readonly string[],
  links: ReadonlyArray<{ processGroup: string; materialGroup: string }>,
  selectable: readonly string[],
): string[] {
  const groups = new Set(materialGroups);
  const allowed = new Set(selectable);
  return [
    ...new Set(
      links
        .filter((l) => groups.has(l.materialGroup) && allowed.has(l.processGroup))
        .map((l) => l.processGroup),
    ),
  ].sort();
}

export function processChoiceConflict(
  classification:
    { family?: string | null; geometricFamily?: string | null } | null | undefined,
): string | null {
  const chosenGroup = familyToProcessGroupLabel(classification?.family);
  const geometricGroup = familyToProcessGroupLabel(classification?.geometricFamily);
  if (!chosenGroup || !geometricGroup || chosenGroup === geometricGroup) return null;
  return `This part's Process is ${chosenGroup}, but its geometry reads as ${geometricGroup} (${classification?.geometricFamily ?? ''}). Set its Process to ${geometricGroup}; reanalyzing as ${chosenGroup} will not change this.`;
}
