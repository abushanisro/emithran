import type { ReferenceTablePayload } from './reference-table-format';

const labelOf = (key: string): string =>
  key
    .split('_')
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');

const isCell = (v: unknown): v is string | number | boolean =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

function columnsOf(
  rows: ReadonlyArray<Record<string, unknown>>,
  first: readonly string[],
  skip: ReadonlySet<string>,
  last: string,
) {
  const seen: string[] = [...first];
  for (const r of rows)
    for (const [k, v] of Object.entries(r))
      if (!skip.has(k) && !seen.includes(k) && isCell(v) && v !== '') seen.push(k);
  return [...seen.filter((c) => c !== last), last].map((name) => ({
    name,
    label: labelOf(name),
  }));
}

export interface SourceTable extends ReferenceTablePayload {
  matchedRowKeys: Record<string, string>;
}

const MACHINE_SKIP: ReadonlySet<string> = new Set([
  'id',
  'organization_id',
  'user_id',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'specs',
  'machine_class',
  'location',
]);

export function machineSourceTable(
  rows: ReadonlyArray<Record<string, any>>,
  machine: { id: string; machineClass: string; location: string | null },
  column: string,
): SourceTable {
  const valueColumn = column.replace(/^specs\./, '');
  const flat = rows
    .map((r) => {
      const specs =
        r.specs && typeof r.specs === 'object' && !Array.isArray(r.specs)
          ? (r.specs as Record<string, unknown>)
          : {};
      const out: Record<string, unknown> = {
        id: String(r.id),
        machine_name: r.machine_name,
      };
      for (const [k, v] of Object.entries(specs)) if (isCell(v)) out[k] = v;
      for (const [k, v] of Object.entries(r))
        if (!MACHINE_SKIP.has(k) && isCell(v)) out[k] = v;
      return out;
    })
    .sort((a, b) => String(a.machine_name).localeCompare(String(b.machine_name)));
  return {
    id: `mhr_records:${machine.machineClass}:${machine.location ?? ''}`,
    tableName: `HR Rates machines: ${machine.machineClass}${machine.location ? ` (${machine.location})` : ''}`,
    columnDefinitions: columnsOf(flat, ['machine_name'], MACHINE_SKIP, valueColumn),
    rows: flat,
    matchedRowKeys: { id: machine.id },
  };
}

const MATERIAL_SKIP: ReadonlySet<string> = new Set([
  'id',
  'organization_id',
  'user_id',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
]);

export interface MaterialProperty {
  raw_material_id: string;
  property_key: string;
  value_num: unknown;
}

export function materialSourceTable(
  rows: ReadonlyArray<Record<string, any>>,
  material: { id: string; group: string | null },
  column: string,
  properties: ReadonlyArray<MaterialProperty> = [],
): SourceTable {
  const propsOf = new Map<string, Record<string, number>>();
  for (const p of properties) {
    const v = p.value_num == null || p.value_num === '' ? NaN : Number(p.value_num);
    if (!Number.isFinite(v)) continue;
    const id = String(p.raw_material_id);
    propsOf.set(id, { ...(propsOf.get(id) ?? {}), [p.property_key]: v });
  }
  const flat = rows
    .map((r) => {
      const own: Record<string, unknown> = Object.fromEntries(
        Object.entries(r).filter(
          ([k, v]) => k === 'id' || (!MATERIAL_SKIP.has(k) && isCell(v)),
        ),
      );
      for (const [k, v] of Object.entries(propsOf.get(String(r.id)) ?? {}))
        if (!(k in r) && !MATERIAL_SKIP.has(k)) own[k] = v;
      return own;
    })
    .sort((a, b) => String(a['name'] ?? '').localeCompare(String(b['name'] ?? '')));
  return {
    id: `raw_materials:${material.group ?? ''}`,
    tableName: `Raw Materials${material.group ? `: ${material.group}` : ''}`,
    columnDefinitions: columnsOf(flat, ['name', 'grade'], MATERIAL_SKIP, column),
    rows: flat,
    matchedRowKeys: { id: material.id },
  };
}
