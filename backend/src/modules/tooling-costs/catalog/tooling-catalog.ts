import { MEMORY_DOMAINS } from '../../processes/reference-domains';

export type CatalogUnit = 'each' | 'kg' | 'cavity';

export interface CatalogTableDef {
  table: string;
  kind: string;
  nameColumn: string;
  costColumn: string;
  unit: CatalogUnit;
  detailColumns: string[];
  quantityColumn?: string;
  currencyColumn?: string;
  nameIsKey?: boolean;
  describe?: (row: Record<string, unknown>) => string;
}

export const SHEET_METAL_COMPONENT_TABLE = 'sm_lookup_tooling_component_costs';

const dieComponents = (kind: string): CatalogTableDef => ({
  table: 'componentStandardCosts',
  kind,
  nameColumn: 'Name',
  costColumn: 'Cost (USD)',
  unit: 'each',
  detailColumns: ['Model', 'Size (mm)', 'Weight (kg)'],
});

const corebox = (table: string): CatalogTableDef => ({
  table,
  kind: 'Corebox',
  nameColumn: 'Type',
  costColumn: 'One Cavity Cost (USD)',
  unit: 'cavity',
  detailColumns: [],
});

export const WORKHOLDING_PRICE_TABLE = 'tblWorkholdingItemPrices';

function workholdingDetails(row: Record<string, unknown>): string {
  const text = (column: string) =>
    present(row[column]) ? String(row[column]).trim() : '';
  const maxMm = parseCatalogNumber(row['SizeMaxMm']),
    pack = parseCatalogNumber(row['PackQty']);
  return [
    [text('Brand'), text('PartNumber')].filter(Boolean).join(' '),
    maxMm !== null && maxMm > 0 ? `for a piece up to ${maxMm} mm` : '',
    pack !== null && pack > 1 ? `set of ${pack}` : '',
    text('Region') ? `${text('Region')} price` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export const TOOLING_CATALOGS: Readonly<Record<string, readonly CatalogTableDef[]>> = {
  injection_molding: [
    {
      table: 'cmStandardToolingComponents',
      kind: 'Mold component',
      nameColumn: 'name',
      costColumn: 'unit_cost_usd',
      unit: 'each',
      detailColumns: ['notes'],
      quantityColumn: 'quantity',
    },
    {
      table: 'digital_factory_tool_materials_usa',
      kind: 'Tool steel',
      nameColumn: 'name',
      costColumn: 'materialCostUsdPerKg',
      unit: 'kg',
      detailColumns: ['hardness'],
    },
  ],
  die_casting: [dieComponents('Die component'), corebox('coreboxMaterial')],
  sand_casting: [corebox('lookupTables_Component_tblCoreboxMaterial')],
  sheet_plastic: [
    {
      table: 'standardToolingComponents',
      kind: 'Tooling component',
      nameColumn: 'Name',
      costColumn: 'Unit Cost (USD)',
      unit: 'each',
      detailColumns: [],
    },
  ],
  sheet_transfer_die: [dieComponents('Die component')],
  hydroforming: [dieComponents('Die component')],
  sheet_roll_forming: [dieComponents('Roll-form component')],
  machining: [
    {
      table: 'tblToolCost',
      kind: 'Cutting tool',
      nameColumn: 'ToolType',
      costColumn: 'ToolCostUSD',
      unit: 'each',
      detailColumns: ['DiameterMm', 'ToolSeries', 'Construction'],
    },
    {
      table: WORKHOLDING_PRICE_TABLE,
      kind: 'Workholding',
      nameColumn: 'Item',
      costColumn: 'Price',
      currencyColumn: 'Currency',
      unit: 'each',
      detailColumns: [],
      nameIsKey: true,
      describe: workholdingDetails,
    },
  ],
  sheet_metal: [
    {
      table: SHEET_METAL_COMPONENT_TABLE,
      kind: 'Die component',
      nameColumn: 'component_name',
      costColumn: 'cost_usd',
      unit: 'each',
      detailColumns: ['model', 'size_mm', 'weight_kg'],
    },
  ],
};

export interface ToolingCatalogItem {
  id: string;
  kind: string;
  name: string;
  details: string;
  unitCostUsd: number;
  unit: CatalogUnit;
  typicalQuantity: number | null;
  source: { dataset: string; table: string; row: number };
  listPrice?: { amount: number; currency: string };
}

export const catalogItemId = (dataset: string, table: string, row: number): string =>
  `${dataset}:${table}:${row}`;

const keyAsWords = (key: string): string => {
  const words = key.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function parseCatalogNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/,/g, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const present = (v: unknown) => v !== null && v !== undefined && v !== '';

export function catalogItems(
  def: CatalogTableDef,
  dataset: string,
  rows: ReadonlyArray<Record<string, unknown>>,
  toUsd?: (amount: number, currency: string) => number | null,
): { items: ToolingCatalogItem[]; unpriced: string[] } {
  const items: ToolingCatalogItem[] = [];
  const unpriced: string[] = [];
  rows.forEach((r, row) => {
    const raw = present(r[def.nameColumn]) ? String(r[def.nameColumn]).trim() : '';
    const name = raw && def.nameIsKey ? keyAsWords(raw) : raw;
    const price = parseCatalogNumber(r[def.costColumn]);
    if (!name || price === null) {
      unpriced.push(name || `(row ${row}: no name)`);
      return;
    }
    const currency =
      def.currencyColumn && present(r[def.currencyColumn])
        ? String(r[def.currencyColumn]).trim().toUpperCase()
        : 'USD';
    const cost = currency === 'USD' ? price : (toUsd?.(price, currency) ?? null);
    if (cost === null) {
      unpriced.push(
        `${name} (priced in ${currency}, with no rate to the US dollar on file)`,
      );
      return;
    }
    items.push({
      id: catalogItemId(dataset, def.table, row),
      kind: def.kind,
      name,
      details: def.describe
        ? def.describe(r)
        : def.detailColumns
            .filter((c) => present(r[c]))
            .map((c) => `${c} ${r[c]}`)
            .join(', '),
      unitCostUsd: cost,
      unit: def.unit,
      typicalQuantity: def.quantityColumn
        ? parseCatalogNumber(r[def.quantityColumn])
        : null,
      source: { dataset, table: def.table, row },
      ...(currency === 'USD' ? {} : { listPrice: { amount: price, currency } }),
    });
  });
  return { items, unpriced };
}

const DOMAIN_LABELS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(MEMORY_DOMAINS.map((d) => [d.key, d.label])),
  machining: 'Machining',
  sheet_metal: 'Sheet Metal',
};

export const catalogDomains = () =>
  Object.keys(TOOLING_CATALOGS).map((key) => ({ key, label: DOMAIN_LABELS[key] ?? key }));

export const memorySourceVersion = (domain: string) =>
  MEMORY_DOMAINS.find((d) => d.key === domain)?.sourceVersion ?? null;

export function catalogSourceProblem(
  row: { process: string | null; source: string | null; isCustom: boolean },
  catalog: { label: string; items: ReadonlyArray<{ id: string }> } | null,
): string | null {
  if (!row.source) return null;
  if (row.isCustom) return 'A custom item has no catalog source';
  if (!row.process || !catalog) return 'A catalog item needs its manufacturing process';
  if (!catalog.items.some((i) => i.id === row.source))
    return `${row.source} is not an item of the ${catalog.label} tooling catalog`;
  return null;
}
