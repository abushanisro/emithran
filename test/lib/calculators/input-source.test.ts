import { describe, expect, it } from 'vitest';

import type { CalculationTraceStep } from '@/lib/api/hooks/useBOMItems';
import {
  calculationPanel,
  calculatorFieldPanel,
  costingInputPanel,
  evidenceOfRef,
  isSheetMetalLibraryTable,
  lookupPanel,
  NOT_YET_SOURCED,
  opensTable,
  showsFeatures,
  smTablePanel,
  variablePanel,
  type SourceRef,
} from '@/lib/calculators/input-source';
import { isMatchedLookupRow } from '@/lib/calculators/lookup-row-match';
import { loadSourcePanel } from '@/lib/calculators/source-panel';

describe('opensTable / evidenceOfRef', () => {
  it('opens a record, table or calculation; a CAD measurement shows its faces instead', () => {
    expect(
      opensTable({ kind: 'variable', domain: 'sand_casting', name: 'ambientTemp' }),
    ).toBe(true);
    expect(opensTable({ kind: 'cad', evidence: 'part_volume' })).toBe(false);
    expect(opensTable(undefined)).toBe(false);
    expect(
      evidenceOfRef({
        kind: 'calculation',
        name: 'Metal',
        evidence: 'part_volume',
        steps: [],
      }),
    ).toBe('part_volume');
    expect(
      evidenceOfRef({
        kind: 'material',
        materialId: 'm',
        materialName: 'Al',
        column: 'density_kg_m3',
      }),
    ).toBeUndefined();
  });
});

describe('lookupPanel', () => {
  const table = {
    key: 'lookupTables_Component_tblGrindingDimensions',
    columns: ['Max Weight (kg)', 'Ingate Height (mm)', 'Riser Height (mm)'],
    rows: [
      { 'Max Weight (kg)': 1, 'Ingate Height (mm)': 2, 'Riser Height (mm)': 3 },
      { 'Max Weight (kg)': 5, 'Ingate Height (mm)': 2, 'Riser Height (mm)': 6 },
    ],
  };
  const ref = (
    row: Record<string, number> | null,
  ): Extract<SourceRef, { kind: 'lookup' }> => ({
    kind: 'lookup',
    domain: 'sand_casting',
    table: table.key,
    column: 'Riser Height (mm)',
    row,
  });

  it("outlines the row the engine read and puts the value's column last", () => {
    const p = lookupPanel(ref({ 'Max Weight (kg)': 5 }), table, 6);
    expect(p.matchedRowKeys).toEqual({ 'Max Weight (kg)': 5 });
    expect(p.column_definitions.at(-1)!.name).toBe('Riser Height (mm)');
    expect(p.tableName).toBe('tblGrindingDimensions');
  });

  it("without the engine's row, outlines the one row holding the value, and says so", () => {
    const p = lookupPanel(ref(null), table, 3);
    expect(p.matchedRowKeys).toEqual({ 'Riser Height (mm)': 3 });
    expect(p.note).toMatch(/value in use/);
  });

  it('outlines no row when two rows hold the value: picking one would be a guess', () => {
    const p = lookupPanel({ ...ref(null), column: 'Ingate Height (mm)' }, table, 2);
    expect(p.matchedRowKeys).toBeNull();
    expect(p.note).toMatch(/2 rows/);
  });
});

describe('variablePanel', () => {
  it("lists the domain's variables (not its lookup tables, operations or wage grades) with the variable outlined and its value last", () => {
    const p = variablePanel(
      { kind: 'variable', domain: 'sand_casting', name: 'ambientTemp' },
      [
        {
          key: 'ambientTemp',
          category: 'variable',
          value: '21',
          unitType: 'Temperature',
          notes: null,
        },
        {
          key: 'lookupTables_Component_tblX',
          category: 'lookup_table',
          value: null,
          unitType: null,
          notes: null,
        },
        {
          key: 'Core Making',
          category: 'operation',
          value: null,
          unitType: null,
          notes: null,
        },
        {
          key: 'Moulder',
          category: 'wage_grade',
          value: '18',
          unitType: null,
          notes: null,
        },
      ],
    );
    expect(p.rows).toEqual([
      { key: 'ambientTemp', unit_type: 'Temperature', notes: null, value: '21' },
    ]);
    expect(p.matchedRowKeys).toEqual({ key: 'ambientTemp' });
    expect(p.column_definitions.at(-1)!.name).toBe('value');
  });
});

describe('calculationPanel', () => {
  it('shows each step with where it came from and outlines the result', () => {
    const steps: CalculationTraceStep[] = [
      {
        fieldName: 'Volume',
        displayLabel: 'Part Volume (mm³)',
        kind: 'input',
        value: 14520.77,
        unit: 'mm³',
        source: 'part volume (mm³)',
      },
      {
        fieldName: 'Poured Weight',
        displayLabel: 'Poured Weight (kg)',
        kind: 'calculated',
        value: 0.0802,
        unit: 'kg',
        formula: '{Net} + {Gating} + {Risers}',
      },
    ];
    const p = calculationPanel({
      kind: 'calculation',
      name: 'Sand Casting - Metal per casting',
      evidence: 'part_volume',
      steps,
    });
    expect(p.rows).toEqual([
      {
        field: 'Part Volume (mm³)',
        source: 'part volume (mm³)',
        unit: 'mm³',
        value: 14520.77,
      },
      {
        field: 'Poured Weight (kg)',
        source: '{Net} + {Gating} + {Risers}',
        unit: 'kg',
        value: 0.0802,
      },
    ]);
    expect(p.matchedRowKeys).toEqual({ field: 'Poured Weight (kg)' });
    expect(p.note).toMatch(/faces/);
  });
});

describe('smTablePanel', () => {
  const ref = (
    row: Record<string, string | number> | null,
    column = 'cutting_speed_m_per_min',
  ): Extract<SourceRef, { kind: 'smTable' }> => ({
    kind: 'smTable',
    table: 'sm_lookup_laser_cut',
    column,
    row,
  });
  const byName = {
    tableName: 'sm_lookup_laser_cut',
    columnDefinitions: [
      { name: 'cutting_speed_m_per_min', label: 'Cutting Speed' },
      { name: 'material', label: 'Material' },
      { name: 'thickness_mm', label: 'Thickness' },
      { name: 'pierce_time_min', label: 'Pierce Time' },
    ],
    rows: [
      {
        id: '1',
        rowData: {
          material: 'Carbon Steel',
          thicknessMm: 2,
          cuttingSpeedMPerMin: 8,
          pierceTimeMin: 0.01,
        },
      },
      {
        id: '2',
        rowData: {
          material: 'Carbon Steel',
          thicknessMm: 3,
          cuttingSpeedMPerMin: 6,
          pierceTimeMin: 0.01,
        },
      },
    ],
  };

  it("unwraps the rows, puts the value's column last and outlines the row the engine read", () => {
    const p = smTablePanel(ref({ material: 'Carbon Steel', thicknessMm: 3 }), byName, 6);
    expect(p.rows).toEqual(byName.rows.map((r) => r.rowData));
    expect(p.column_definitions.map((c) => c.name)).toEqual([
      'material',
      'thickness_mm',
      'pierce_time_min',
      'cutting_speed_m_per_min',
    ]);
    expect(p.rows.filter((r) => isMatchedLookupRow(r, p.matchedRowKeys))).toEqual([
      byName.rows[1]!.rowData,
    ]);
  });

  it('takes plain rows (a machine-library table) as they are', () => {
    const turret = {
      tableName: 'Turret Press machines',
      columnDefinitions: [
        { name: 'machine_name', label: 'Machine' },
        { name: 'punch_rate_cycles_min', label: 'Punch Rate' },
      ],
      rows: [
        { machineName: 'A', punchRateCyclesMin: 500 },
        { machineName: 'B', punchRateCyclesMin: 500 },
      ],
    };
    const p = smTablePanel(
      {
        kind: 'smTable',
        table: 'turret_machines',
        column: 'punch_rate_cycles_min',
        row: { machine_name: 'A' },
      },
      turret,
      500,
    );
    expect(p.rows).toEqual(turret.rows);
    expect(p.rows.filter((r) => isMatchedLookupRow(r, p.matchedRowKeys))).toEqual([
      turret.rows[0],
    ]);
  });

  it("without the engine's row, outlines the one row holding the value (either key spelling), else none", () => {
    expect(smTablePanel(ref(null), byName, 8).matchedRowKeys).toEqual({
      cutting_speed_m_per_min: 8,
    });
    const shared = smTablePanel(ref(null, 'pierce_time_min'), byName, 0.01);
    expect(shared.matchedRowKeys).toBeNull();
    expect(shared.note).toMatch(/2 rows/);
  });

  it('opens a table, and names which tables have their own endpoint', () => {
    expect(opensTable(ref(null))).toBe(true);
    expect(isSheetMetalLibraryTable('stroke_rate_factor')).toBe(true);
    expect(isSheetMetalLibraryTable('press_brake_machines')).toBe(true);
    expect(isSheetMetalLibraryTable('sm_lookup_laser_cut')).toBe(false);
  });
});

describe('lookupPanel on camelCased rows', () => {
  it('finds the row holding the value when the API camelCased its keys (cutting_speed arrives as cuttingSpeed)', () => {
    const p = lookupPanel(
      {
        kind: 'lookup',
        domain: 'machining',
        table: 'tblDrilling',
        column: 'cutting_speed',
        row: null,
      },
      {
        key: 'tblDrilling',
        columns: ['material_cut_code', 'cutting_speed'],
        rows: [
          { materialCutCode: 1, cuttingSpeed: 30 },
          { materialCutCode: 2, cuttingSpeed: 45 },
        ],
      },
      45,
    );
    expect(p.matchedRowKeys).toEqual({ cutting_speed: 45 });
  });
});

describe('calculatorFieldPanel', () => {
  const ref: Extract<SourceRef, { kind: 'calculatorField' }> = {
    kind: 'calculatorField',
    calculator: 'Machining - Rough Turning',
    field: 'Approach Length',
    defaults: [
      {
        field: 'Rough Depth of Cut',
        value: 2,
        unit: 'mm',
        source: 'the Machining calculator workbook, Turning sheet: depth of cut t = 2 mm',
      },
      {
        field: 'Approach Length',
        value: 10,
        unit: 'mm',
        source:
          'the Machining calculator workbook, Turning sheet: the length of cut plus 10 mm',
      },
      { field: 'Range Position', value: 0.5, unit: null, source: null },
    ],
  };

  it("lists the calculator's input defaults with where each comes from, the field's row outlined and the default last", () => {
    const p = calculatorFieldPanel(ref);
    expect(p.tableName).toBe('Machining - Rough Turning: input defaults');
    expect(p.column_definitions.map((c) => c.label)).toEqual([
      'Field',
      'Unit',
      'Source',
      'Default',
    ]);
    expect(p.rows).toHaveLength(3);
    expect(p.matchedRowKeys).toEqual({ field: 'Approach Length' });
    expect(p.rows.filter((r) => isMatchedLookupRow(r, p.matchedRowKeys))).toEqual([
      {
        field: 'Approach Length',
        unit: 'mm',
        source:
          'the Machining calculator workbook, Turning sheet: the length of cut plus 10 mm',
        value: 10,
      },
    ]);
  });

  it('says "not yet sourced" for a default with no stated source, never inventing one', () => {
    expect(
      calculatorFieldPanel(ref).rows.find((r) => r.field === 'Range Position')?.source,
    ).toBe(NOT_YET_SOURCED);
  });

  it('outlines nothing when the field is not among the defaults', () => {
    expect(
      calculatorFieldPanel({ ...ref, field: 'Turned Diameter' }).matchedRowKeys,
    ).toBeNull();
  });
});

describe('costingInputPanel', () => {
  const resolved = {
    batchSize: 100,
    location: 'USA',
    annualVolume: 1200,
    productionLifeYears: 5,
    provenance: {
      batchSize: 'derived',
      location: 'request',
      annualVolume: 'item_column',
      productionLifeYears: 'default',
    },
  };

  it("lists the part's costing inputs with where each came from, the ref's outlined", () => {
    const p = costingInputPanel(
      { kind: 'costingInput', field: 'batchSize' },
      resolved,
      100,
    );
    expect(p.rows.map((r) => [r.input, r.source, r.value])).toEqual([
      ['Batch size', "Worked out from the part's annual volume", 100],
      ['Annual volume', 'Set on the part', 1200],
      ['Production life (years)', 'The default', 5],
      ['Location', 'Chosen for this costing', 'USA'],
    ]);
    expect(
      p.rows.filter((r) => isMatchedLookupRow(r, p.matchedRowKeys)).map((r) => r.input),
    ).toEqual(['Batch size']);
  });

  it('without the resolved inputs, the one input with the value in use', () => {
    expect(
      costingInputPanel({ kind: 'costingInput', field: 'batchSize' }, null, 50).rows,
    ).toEqual([{ input: 'Batch size', source: '—', value: 50 }]);
  });
});

describe('the new kinds open a table; CAD refs still light the model', () => {
  it('a calculatorField and a costingInput ref open their table; faces and features show on the model', () => {
    expect(
      opensTable({ kind: 'calculatorField', calculator: 'c', field: 'f', defaults: [] }),
    ).toBe(true);
    expect(opensTable({ kind: 'costingInput', field: 'batchSize' })).toBe(true);
    expect(opensTable({ kind: 'faces', label: 'x', faceIds: [1] })).toBe(false);
    expect(
      showsFeatures({ kind: 'features', label: 'x', features: [{ featureId: 'a' }] }),
    ).toBe(true);
  });

  it('loadSourcePanel builds the calculatorField, costingInput and calculation panels with no request, and none for a CAD ref', async () => {
    await expect(
      loadSourcePanel(
        {
          kind: 'calculatorField',
          calculator: 'c',
          field: 'f',
          defaults: [{ field: 'f', value: 1, unit: null, source: null }],
        },
        1,
      ),
    ).resolves.toMatchObject({ matchedRowKeys: { field: 'f' } });
    await expect(
      loadSourcePanel({ kind: 'costingInput', field: 'location' }, 'USA'),
    ).resolves.toMatchObject({ rows: [{ input: 'Location', value: 'USA' }] });
    await expect(
      loadSourcePanel({ kind: 'calculation', name: 'n', evidence: null, steps: [] }, 1),
    ).resolves.toMatchObject({ tableName: 'n' });
    await expect(
      loadSourcePanel({ kind: 'faces', label: 'x', faceIds: [1] }, 1),
    ).resolves.toBeNull();
    await expect(loadSourcePanel(undefined, 1)).resolves.toBeNull();
  });
});
