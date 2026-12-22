interface SmLookupBridgeEntry {
  table: string;
  displayName: string;
  description: string;
  filter?: { column: string; values: string[] };
  orderBy?: string;
  keyPattern?: string;
}

export const SM_LOOKUP_READONLY_TABLES = new Set(['sm_reference_data']);

export const SM_LOOKUP_BRIDGE: Record<string, Record<string, SmLookupBridgeEntry[]>> = {
  'Sheet Metal': {
    Cutting: [
      {
        table: 'sm_lookup_waterjet_cut',
        displayName: 'Waterjet Cutting Speed',
        description:
          'Cutting speed (mm/min), pierce time (sec), and kerf (mm) by material and thickness — migration 398',
        orderBy: 'material,thickness_mm',
      },
      {
        table: 'sm_lookup_waterjet_abrasive_rate',
        displayName: 'Waterjet Abrasive Consumption',
        description:
          'Garnet abrasive consumption rate (kg/min of active cutting) by pump tier — migration 415',
      },
      {
        table: 'sm_lookup_op_setup_time',
        displayName: 'Waterjet Setup Time',
        description: 'Per-batch setup time (min) — migration 416',
        filter: { column: 'operation', values: ['waterjet'] },
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions waterjet, oxyfuel, or plasma — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%waterjet%,%oxyfuel%,%plasma%',
      },
    ],
    'Sheet Metal Fabrication': [
      {
        table: 'sm_lookup_turret_punch',
        displayName: 'Turret Punch Cycle-Time Params',
        description:
          'Hits/min, nibble speed (mm/min), and tool-change time (sec) by thickness — migration 414',
        orderBy: 'thickness_mm',
      },
      {
        table: 'sm_lookup_op_setup_time',
        displayName: 'Turret Punch Setup Time',
        description: 'Per-batch setup time (min) — migration 416',
        filter: { column: 'operation', values: ['turret_punch'] },
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions turret, punch, or nibble — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%turret%,%punch%,%nibbl%',
      },
    ],
    'Laser Cutting': [
      {
        table: 'sm_lookup_laser_cut',
        displayName: 'Laser Cutting Speed',
        description:
          'Cutting speed (m/min) and kerf (mm) by material, thickness, and laser power — migration 300',
        orderBy: 'material,thickness_mm',
      },
      {
        table: 'sm_lookup_op_setup_time',
        displayName: 'Laser Setup Time',
        description: 'Per-batch setup time (min) — migration 416',
        filter: { column: 'operation', values: ['fiber_laser'] },
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions laser — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%laser%',
      },
    ],
    'Bending/Floating /Forming': [
      {
        table: 'sm_lookup_manual_stroke',
        displayName: 'Press Brake Stroke Time',
        description:
          'Manual stroke time (sec) by thickness, tonnage, and complexity — migration 300',
        orderBy: 'thickness_mm,tonnage',
      },
      {
        table: 'sm_lookup_tool_setup',
        displayName: 'Press Brake Tool Setup Time',
        description: 'Tool loading time (min) by tool length — migration 300',
        filter: { column: 'setup_type', values: ['brake'] },
      },
      {
        table: 'sm_lookup_op_setup_time',
        displayName: 'Press Brake Setup Time',
        description: 'Per-batch setup time (min) — migration 416',
        filter: { column: 'operation', values: ['press_brake'] },
      },
      {
        table: 'sm_lookup_tool_setup',
        displayName: 'Press Tool Setup Time (Drawing/Forming/Stamping)',
        description:
          'Tool loading time (min) by tonnage — migration 300 (press variant, distinct rows from the brake variant above)',
        filter: { column: 'setup_type', values: ['press'] },
      },
      {
        table: 'sm_lookup_handling_time',
        displayName: 'Part Handling Time',
        description: 'Handling time (min) by part weight bracket — migration 300',
        orderBy: 'weight_max_kg',
      },
      {
        table: 'sm_lookup_roll_forming',
        displayName: 'Roll Forming Line Speed / Setup Time',
        description: 'Line speed (m/min) and tooling setup time (min) — migration 442',
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions bend, draw, press, roll, form, or stamp — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%bend%,%draw%,%press%,%roll%,%form%,%stamp%',
      },
    ],
    'Press Brake': [
      {
        table: 'sm_lookup_manual_stroke',
        displayName: 'Press Brake Stroke Time',
        description:
          'Manual stroke time (sec) by thickness, tonnage, and complexity — migration 300',
        orderBy: 'thickness_mm,tonnage',
      },
      {
        table: 'sm_lookup_tool_setup',
        displayName: 'Press Brake Tool Setup Time',
        description: 'Tool loading time (min) by tool length — migration 300',
        filter: { column: 'setup_type', values: ['brake'] },
      },
      {
        table: 'sm_lookup_op_setup_time',
        displayName: 'Press Brake Setup Time',
        description: 'Per-batch setup time (min) — migration 416',
        filter: { column: 'operation', values: ['press_brake'] },
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions bend or press — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%bend%,%press%',
      },
    ],
    Forming: [
      {
        table: 'sm_lookup_manual_stroke',
        displayName: 'Hole Extrusion (Burring) Stroke Time',
        description:
          'Manual stroke time (sec) by thickness, tonnage, and complexity — same table Press Brake uses, migration 300',
        orderBy: 'thickness_mm,tonnage',
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions form, extrusion, or burr — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%form%,%extrus%,%burr%',
      },
    ],
    Drilling: [
      {
        table: 'sm_lookup_op_setup_time',
        displayName: 'Tapping Setup Time',
        description: 'Per-batch setup time (min) — migration 416',
        filter: { column: 'operation', values: ['tapping'] },
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions tap, drill, or hole — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%tap%,%drill%,%hole%',
      },
    ],
    Finishing: [
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions deburr, deslag, edge, or finish — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%deburr%,%deslag%,%edge%,%finish%',
      },
    ],
    Inspection: [
      {
        table: 'sm_lookup_sampling_plan',
        displayName: 'AQL Sampling Plan',
        description:
          'Sample quantity by batch-size range and complexity level — migration 300',
        orderBy: 'batch_size_from',
      },
      {
        table: 'sm_lookup_inspection_time',
        displayName: 'Per-Piece Inspection Time',
        description: 'Inspection time (min) by part complexity tier — migration 412',
        orderBy: 'complexity',
      },
      {
        table: 'inspection_operation_defaults',
        displayName: 'Feature Inspection Cycle Time',
        description:
          'Cycle time (sec) per feature type and inspection method (visual/caliper/height_gauge/cmm) — migration 423',
        orderBy: 'feature,method',
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions tolerance, inspection, sampling, aql, or cmm — read-only, not yet wired to a live calculator (migration 479+)',
        keyPattern: '%tolerance%,%inspect%,%sampling%,%aql%,%cmm%',
      },
    ],
    'Material Usage': [
      {
        table: 'sm_material_usage_reference',
        displayName: 'Material Density & Shear Strength',
        description:
          'density_kg_m3 and shear_strength_mpa by material — the real live values Gross/Net Usage\'s "Material Density"/"Shear Strength" database-lookup fields resolve from (migration 502 view over raw_materials)',
        orderBy: 'material',
      },
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions material type or blank addendum — read-only, not yet wired to a live calculator (migration 479+). Deliberately narrow: broader terms like "material" or "sheet" would pull in unrelated cutting-rate data from other routes.',
        keyPattern: '%materialType%,%blankAddendum%',
      },
    ],
    'Raw Material': [
      {
        table: 'sm_reference_data',
        displayName: 'Reference Data (Staged Import)',
        description:
          'Staged reconciliation export rows whose key mentions material type — read-only, not yet wired to a live calculator (migration 479+). This route has no live sm_lookup_* dependency at all (see comment above); this panel is reference-only.',
        keyPattern: '%materialType%',
      },
    ],
  },
  Assembly: {
    'Hardware Insertion': [
      {
        table: 'sm_lookup_pem_hardware',
        displayName: 'PEM Hardware Insertion Cycle Time',
        description:
          'PEM part spec and insertion cycle time (sec) by hole diameter and sheet thickness — migration 381',
        orderBy: 'hole_diameter_mm,sheet_thickness_mm',
      },
    ],
  },
};

export function getSmLookupBridgeEntries(
  group: string,
  route: string,
): SmLookupBridgeEntry[] {
  return SM_LOOKUP_BRIDGE[group]?.[route] ?? [];
}

export function getAllSmLookupTableNames(): Set<string> {
  const names = new Set<string>();
  for (const group of Object.values(SM_LOOKUP_BRIDGE)) {
    for (const entries of Object.values(group)) {
      for (const entry of entries) names.add(entry.table);
    }
  }
  return names;
}

export const SM_LOOKUP_READONLY_COLUMNS = new Set(['id', 'created_at', 'updated_at']);
