import type {
  ToolingCatalogDomain,
  ToolingCatalogItem,
} from '@/lib/api/tooling-catalogs';

export function catalogItemFields(item: ToolingCatalogItem) {
  return {
    toolingType: item.kind,
    description: item.name,
    specifications: item.details,
    unitCost: String(item.unitCostUsd),
    quantity: String(item.typicalQuantity ?? 1),
  };
}

const UNIT_TEXT: Record<ToolingCatalogItem['unit'], string> = {
  each: 'each',
  kg: 'per kg',
  cavity: 'per cavity',
};

export function catalogSourceLine(item: ToolingCatalogItem): string {
  const { dataset, table, row } = item.source;
  const usd = Math.round(item.unitCostUsd * 10000) / 10000;
  const price = item.listPrice
    ? `${item.listPrice.amount} ${item.listPrice.currency} (${usd} USD)`
    : `${usd} USD`;
  return `${price} ${UNIT_TEXT[item.unit]}, from ${table} row ${row + 1} (${dataset})`;
}

export function defaultAmortization(
  inputs: { annualVolume: number | null; productionLifeYears: number } | undefined,
): { parts: number; why: string } | null {
  if (!inputs?.annualVolume || !(inputs.productionLifeYears > 0)) return null;
  return {
    parts: Math.round(inputs.annualVolume * inputs.productionLifeYears),
    why: `${inputs.annualVolume.toLocaleString('en-US')} parts a year x ${inputs.productionLifeYears} years of production life`,
  };
}

export interface ToolingOrigin {
  isCustom?: boolean | null;
  catalogSource?: string | null;
  fromAppliedRoute?: boolean | null;
}

export function catalogSourceLabel(r: ToolingOrigin): string | null {
  if (r.catalogSource && /^[^:]+:[^:]+:[0-9]+$/.test(r.catalogSource))
    return 'from the catalog';
  if (r.fromAppliedRoute) return 'costed by the route';
  return r.isCustom ? 'custom item' : null;
}

export const CUSTOM_ITEM = '__custom__';
export const ROUTE_ITEM = '__route__';

export function savedItemChoice(r: ToolingOrigin | null | undefined): string {
  if (!r) return '';
  if (r.catalogSource) return r.catalogSource;
  if (r.fromAppliedRoute) return ROUTE_ITEM;
  return r.isCustom ? CUSTOM_ITEM : '';
}

export function toolingTypeOptions(
  items: readonly Pick<ToolingCatalogItem, 'kind'>[] | undefined,
  current: string | null | undefined,
): string[] {
  const kinds = [...new Set((items ?? []).map((i) => i.kind))].sort((a, b) =>
    a.localeCompare(b),
  );
  const own = current?.trim();
  return own && !kinds.some((k) => k.toLowerCase() === own.toLowerCase())
    ? [...kinds, own]
    : kinds;
}

export function toolingTypeLabel(type: string | null | undefined): string {
  const words = (type ?? '').replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function domainForProcessGroup(
  group: string | null | undefined,
  domains: readonly ToolingCatalogDomain[],
): string | null {
  const g = group?.trim().toLowerCase();
  if (!g) return null;
  return domains.find((d) => d.label.trim().toLowerCase() === g)?.key ?? null;
}

export function processLabel(
  key: string | null | undefined,
  domains: readonly ToolingCatalogDomain[],
): string {
  if (!key) return '';
  return (
    domains.find((d) => d.key === key)?.label ??
    key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  );
}
