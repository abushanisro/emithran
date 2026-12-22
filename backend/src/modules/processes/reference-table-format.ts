export const KN_PER_TONNE_FORCE = 9.80665;

type Raw = Record<string, unknown> | null | undefined;
const positive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

export function pressForceTonnes(pressForceKn: unknown): number | null {
  return positive(pressForceKn) ? pressForceKn / KN_PER_TONNE_FORCE : null;
}

export function pressForceKnOf(libraryRows: ReadonlyArray<{ raw: Raw }>): number | null {
  return libraryRows.map((r) => r.raw?.press_force_kn).find(positive) ?? null;
}

export function turretNibbleMmPerMin(raw: Raw): number | null {
  const rate = raw?.nibble_rate_cycles_min;
  const dia = raw?.nibble_tool_diameter_mm;
  const overlap = raw?.nibble_tool_overlap_mm;
  if (!positive(rate) || typeof dia !== 'number' || typeof overlap !== 'number')
    return null;
  const step = dia - overlap;
  return step > 0 ? rate * step : null;
}

export interface ReferenceTablePayload {
  id: string;
  tableName: string;
  columnDefinitions: Array<{ name: string; label: string; unit?: string }>;
  rows: Array<Record<string, unknown>>;
}

export function turretMachinesTable(
  machineRows: ReadonlyArray<{ key: string; raw: Raw }>,
  libraryRows: ReadonlyArray<{ key: string; raw: Raw }>,
): ReferenceTablePayload {
  const rows = machineRows
    .map((r) => {
      const name = r.key.replace(/^turretPunchMachine:/, '');
      const library = libraryRows.filter(
        (l) => l.key === `Turret Press (Punch Press):${name}`,
      );
      return {
        machine_name: name,
        punch_rate_cycles_min: positive(r.raw?.punch_rate_cycles_min)
          ? r.raw.punch_rate_cycles_min
          : null,
        tool_change_time_s:
          typeof r.raw?.tool_change_time_s === 'number' ? r.raw.tool_change_time_s : null,
        nibble_speed_mm_per_min: turretNibbleMmPerMin(r.raw),
        machine_tonnage_t: pressForceTonnes(pressForceKnOf(library)),
      };
    })
    .sort((a, b) => a.machine_name.localeCompare(b.machine_name));
  return {
    id: 'machine_library:turret_machines',
    tableName: 'Turret Press machines — punch rate, tool change, nibble speed',
    columnDefinitions: [
      { name: 'machine_name', label: 'Machine' },
      { name: 'punch_rate_cycles_min', label: 'Punch Rate', unit: 'hits/min' },
      { name: 'tool_change_time_s', label: 'Tool Change Time', unit: 's' },
      { name: 'nibble_speed_mm_per_min', label: 'Nibble Speed', unit: 'mm/min' },
      { name: 'machine_tonnage_t', label: 'Machine Tonnage', unit: 't' },
    ],
    rows,
  };
}

export function strokeRateFactorTable(
  rows: ReadonlyArray<{ raw: Raw }>,
): ReferenceTablePayload {
  const table = rows
    .map((r) => ({
      tonnage_t: r.raw?.tonnage_t,
      simple: r.raw?.simple,
      intermediate: r.raw?.intermediate,
      complex: r.raw?.complex,
    }))
    .filter(
      (
        r,
      ): r is {
        tonnage_t: number;
        simple: number;
        intermediate: number;
        complex: number;
      } =>
        typeof r.tonnage_t === 'number' &&
        typeof r.simple === 'number' &&
        typeof r.intermediate === 'number' &&
        typeof r.complex === 'number',
    )
    .sort((a, b) => a.tonnage_t - b.tonnage_t);
  return {
    id: 'lookup_table_1:stroke_rate_factor',
    tableName:
      'Lookup Table 1 — stroke rate factor by machine tonnage and part complexity',
    columnDefinitions: [
      { name: 'tonnage_t', label: 'Machine Tonnage', unit: 't' },
      { name: 'simple', label: 'Simple' },
      { name: 'intermediate', label: 'Intermediate' },
      { name: 'complex', label: 'Complex' },
    ],
    rows: table,
  };
}

export function pressBrakeMachinesTable(
  machineRows: ReadonlyArray<{ key: string; raw: Raw }>,
): ReferenceTablePayload {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const byMachine = new Map<
    string,
    {
      machine_name: string;
      press_force_kn: number | null;
      max_bend_length_mm: number | null;
      bend_cycle_time_s: number | null;
    }
  >();
  for (const r of machineRows) {
    if (num(r.raw?.bend_cycle_time_s) == null) continue;
    const name = String(r.raw?.name ?? r.key.replace(/^[^:]*:/, ''));
    if (byMachine.has(name)) continue;
    byMachine.set(name, {
      machine_name: name,
      press_force_kn: num(r.raw?.press_force_kn),
      max_bend_length_mm: num(r.raw?.max_bend_length_mm),
      bend_cycle_time_s: num(r.raw?.bend_cycle_time_s),
    });
  }
  return {
    id: 'machine_library:press_brake_machines',
    tableName: 'Press brakes — bend cycle time (time per stroke)',
    columnDefinitions: [
      { name: 'machine_name', label: 'Machine' },
      { name: 'press_force_kn', label: 'Press Force', unit: 'kN' },
      { name: 'max_bend_length_mm', label: 'Max Bend Length', unit: 'mm' },
      { name: 'bend_cycle_time_s', label: 'Bend Cycle Time', unit: 's' },
    ],
    rows: [...byMachine.values()].sort((a, b) =>
      a.machine_name.localeCompare(b.machine_name),
    ),
  };
}

export function waterjetMachinesTable(
  machineRows: ReadonlyArray<{ key: string; raw: Raw }>,
): ReferenceTablePayload {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const byMachine = new Map<string, ReturnType<typeof rowOf>>();
  const rowOf = (r: { key: string; raw: Raw }) => ({
    machine_name: r.key.replace(/^Waterjet Cutting Machine:/, ''),
    pressure_n_mm2: num(r.raw?.pressure_n_mm2),
    orifice_diameter_mm: num(r.raw?.orifice_diameter_mm),
    mixing_tube_diameter_mm: num(r.raw?.mixing_tube_diameter_mm),
    abrasive_flow_rate_kg_min: num(r.raw?.abrasive_flow_rate_kg_min),
    rapid_traverse_rate_mm_min: num(r.raw?.rapid_traverse_rate_mm_min),
    nozzle_delay_s: num(r.raw?.nozzle_delay_s),
  });
  for (const r of machineRows) {
    const row = rowOf(r);
    const have = byMachine.get(row.machine_name);
    byMachine.set(
      row.machine_name,
      have
        ? (Object.fromEntries(
            Object.entries(have).map(([k, v]) => [
              k,
              v ?? (row as Record<string, unknown>)[k],
            ]),
          ) as typeof row)
        : row,
    );
  }
  const rows = [...byMachine.values()].sort((a, b) =>
    a.machine_name.localeCompare(b.machine_name),
  );
  return {
    id: 'machine_library:waterjet_machines',
    tableName: 'Waterjet machines — nozzle delay (pierce time) and jet data',
    columnDefinitions: [
      { name: 'machine_name', label: 'Machine' },
      { name: 'pressure_n_mm2', label: 'Pressure', unit: 'N/mm²' },
      { name: 'orifice_diameter_mm', label: 'Orifice', unit: 'mm' },
      { name: 'mixing_tube_diameter_mm', label: 'Mixing Tube', unit: 'mm' },
      { name: 'abrasive_flow_rate_kg_min', label: 'Abrasive Flow', unit: 'kg/min' },
      { name: 'rapid_traverse_rate_mm_min', label: 'Rapid Traverse', unit: 'mm/min' },
      { name: 'nozzle_delay_s', label: 'Nozzle Delay (pierce)', unit: 's' },
    ],
    rows,
  };
}

export const MACHINING_REFERENCE_SOURCE_VERSION = '2026-03';

interface FlatLookupTable {
  columns: string[];
  rows: Array<Record<string, string | number | boolean | null>>;
}

const scalar = (v: unknown) =>
  v === null || ['string', 'number', 'boolean'].includes(typeof v);

function flatRows(rows: any[]): FlatLookupTable['rows'] {
  return rows.map((r) =>
    Object.fromEntries(Object.entries(r ?? {}).filter(([, v]) => scalar(v))),
  ) as FlatLookupTable['rows'];
}

function flattenRecord(
  o: any,
  prefix = '',
  out: Record<string, string | number | boolean | null> = {},
) {
  for (const [k, v] of Object.entries(o ?? {})) {
    const col = prefix ? `${prefix}.${k}` : k;
    if (scalar(v)) out[col] = v as any;
    else if (Array.isArray(v))
      out[col] = v.every(scalar) ? v.join(', ') : JSON.stringify(v);
    else flattenRecord(v, col, out);
  }
  return out;
}

const isRecordArray = (v: unknown): v is any[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every((x) => x && typeof x === 'object' && !Array.isArray(x));

function documentRows(raw: any): FlatLookupTable['rows'] {
  if (!raw || typeof raw !== 'object') return [];
  const arrays = Object.entries(raw).filter(([, v]) => isRecordArray(v)) as Array<
    [string, any[]]
  >;
  if (arrays.length) {
    const [, largest] = arrays.reduce((a, b) => (b[1].length > a[1].length ? b : a));
    return largest.map((r) => flattenRecord(r));
  }
  for (const [field, v] of Object.entries(raw)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const groups = Object.entries(v as Record<string, unknown>);
      if (groups.length && groups.every(([, g]) => isRecordArray(g))) {
        return groups.flatMap(([name, g]) =>
          (g as any[]).map((r) => ({ [field]: name, ...flattenRecord(r) })),
        );
      }
      if (
        groups.length &&
        groups.every(([, g]) => g && typeof g === 'object' && !Array.isArray(g))
      ) {
        return groups.map(([name, g]) => ({ [field]: name, ...flattenRecord(g) }));
      }
    }
  }
  const nested = Object.values(raw)
    .filter(
      (v): v is Record<string, unknown> =>
        !!v && typeof v === 'object' && !Array.isArray(v),
    )
    .flatMap((v) => Object.values(v).filter(isRecordArray)) as any[][];
  if (nested.length)
    return nested
      .reduce((a, b) => (b.length > a.length ? b : a))
      .map((r) => flattenRecord(r));
  return [];
}

export function flattenMachiningLookupTable(table: string, raw: any): FlatLookupTable {
  let rows: FlatLookupTable['rows'];
  if (table === 'tblDrilling' && Array.isArray(raw?.materials)) {
    const construction: Record<string, string> = raw.construction_by_diameter ?? {};
    rows = raw.materials.flatMap((m: any) =>
      Object.entries(m.feed_mm_rev_by_diameter ?? {}).map(([d, feed]) => {
        const c = construction[d] ?? null;
        return {
          material_cut_code: m.material_cut_code,
          hardness: m.hardness,
          construction: c,
          diameter_mm: Number(d),
          cutting_speed_m_min:
            c === 'Solid'
              ? m.cutting_speed_m_min?.solid
              : c === 'Insert-Based'
                ? m.cutting_speed_m_min?.insert_based
                : null,
          feed_mm_rev: feed as number,
        };
      }),
    );
  } else if (table === 'deep_bore_drill_lookup' && Array.isArray(raw?.materials)) {
    rows = raw.materials.flatMap((m: any) =>
      Object.entries(m.feed_mm_rev_by_diameter ?? {}).map(([d, feed]) => ({
        material_cut_code: m.material_cut_code,
        hardness: m.hardness,
        diameter_mm: Number(d),
        cutting_speed_m_min: m.cutting_speed_m_min,
        feed_mm_rev: feed as number,
      })),
    );
  } else if (table === 'tblGeneralTurning' && Array.isArray(raw?.materials)) {
    rows = raw.materials.flatMap((m: any) =>
      Object.entries(m.operations ?? {}).map(([op, v]: [string, any]) => ({
        material_cut_code: m.material_cut_code,
        hardness: m.hardness,
        operation: op,
        cut_depth_mm: v?.cut_depth_mm ?? null,
        cutting_speed_m_min: v?.cutting_speed_m_min ?? null,
        feed_rate_mm_rev: v?.feed_rate_mm_rev ?? null,
      })),
    );
  } else if (Array.isArray(raw)) {
    rows = flatRows(raw);
  } else if (Array.isArray(raw?.rows)) {
    rows = flatRows(raw.rows);
  } else {
    rows = documentRows(raw);
  }
  const columns: string[] = [];
  for (const r of rows)
    for (const k of Object.keys(r)) if (!columns.includes(k)) columns.push(k);
  return { columns, rows };
}

export function variablesAsTable(
  records: Array<{
    key: string;
    value: string | null;
    unit_type: string | null;
    notes: string | null;
  }>,
): FlatLookupTable {
  const rows = records.map((r) => ({
    key: r.key,
    value:
      r.value !== null && r.value !== '' && Number.isFinite(Number(r.value))
        ? Number(r.value)
        : r.value,
    unit_type: r.unit_type,
    notes: r.notes,
  }));
  return { columns: ['key', 'unit_type', 'notes', 'value'], rows };
}
