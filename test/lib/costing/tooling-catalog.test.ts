import { describe, expect, it } from 'vitest';

import {
  CUSTOM_ITEM,
  ROUTE_ITEM,
  catalogItemFields,
  catalogSourceLabel,
  catalogSourceLine,
  domainForProcessGroup,
  defaultAmortization,
  processLabel,
  savedItemChoice,
  toolingTypeLabel,
  toolingTypeOptions,
} from '@/lib/costing/tooling-catalog';
import type { ToolingCatalogItem } from '@/lib/api/tooling-catalogs';

const AIR_POPPET: ToolingCatalogItem = {
  id: '2026-Plastic:cmStandardToolingComponents:0',
  kind: 'Mold component',
  name: 'Air Poppet',
  details: '',
  unitCostUsd: 25,
  unit: 'each',
  typicalQuantity: 30,
  source: { dataset: '2026-Plastic', table: 'cmStandardToolingComponents', row: 0 },
};

const STEEL: ToolingCatalogItem = {
  ...AIR_POPPET,
  id: '2026-Plastic:digital_factory_tool_materials_usa:0',
  kind: 'Tool steel',
  name: 'AISI 1020',
  details: 'hardness 143',
  unitCostUsd: 1.54,
  unit: 'kg',
  typicalQuantity: null,
  source: {
    dataset: '2026-Plastic',
    table: 'digital_factory_tool_materials_usa',
    row: 0,
  },
};

describe('tooling catalog in the Add Tooling dialog', () => {
  it('fills the form from a catalog item: type, description, unit cost and the typical quantity per tool', () => {
    expect(catalogItemFields(AIR_POPPET)).toEqual({
      toolingType: 'Mold component',
      description: 'Air Poppet',
      specifications: '',
      unitCost: '25',
      quantity: '30',
    });
  });

  it('prices a per-kg item per kg and leaves the quantity at one kg for the user to set', () => {
    expect(catalogItemFields(STEEL)).toMatchObject({
      description: 'AISI 1020',
      specifications: 'hardness 143',
      unitCost: '1.54',
      quantity: '1',
    });
  });

  it('says where the price came from, row numbered from 1 as the table shows it', () => {
    expect(catalogSourceLine(AIR_POPPET)).toBe(
      '25 USD each, from cmStandardToolingComponents row 1 (2026-Plastic)',
    );
    expect(catalogSourceLine(STEEL)).toBe(
      '1.54 USD per kg, from digital_factory_tool_materials_usa row 1 (2026-Plastic)',
    );
  });

  it("amortizes over the part's lifetime volume when its annual volume is on file, and says so", () => {
    expect(defaultAmortization({ annualVolume: 10_000, productionLifeYears: 3 })).toEqual(
      {
        parts: 30_000,
        why: '10,000 parts a year x 3 years of production life',
      },
    );
  });

  it('gives no default without a real annual volume (never a made-up figure)', () => {
    expect(
      defaultAmortization({ annualVolume: null, productionLifeYears: 3 }),
    ).toBeNull();
    expect(defaultAmortization(undefined)).toBeNull();
    expect(
      defaultAmortization({ annualVolume: 10_000, productionLifeYears: 0 }),
    ).toBeNull();
  });

  it('labels a process by its catalog domain, and an older saved key readably', () => {
    const domains = [{ key: 'injection_molding', label: 'Plastic Molding' }];
    expect(processLabel('injection_molding', domains)).toBe('Plastic Molding');
    expect(processLabel('quality_inspection', domains)).toBe('Quality Inspection');
    expect(processLabel(null, domains)).toBe('');
  });

  it('says in a few words where a saved row came from: the catalog, the applied route, a custom item, or nothing for a row saved before the catalog', () => {
    expect(
      catalogSourceLabel({
        isCustom: false,
        catalogSource: '2026-Plastic:cmStandardToolingComponents:0',
      }),
    ).toBe('from the catalog');
    expect(catalogSourceLabel({ isCustom: true, catalogSource: null })).toBe(
      'custom item',
    );
    expect(catalogSourceLabel({ isCustom: false, catalogSource: null })).toBeNull();
    expect(
      catalogSourceLabel({ isCustom: true, catalogSource: null, fromAppliedRoute: true }),
    ).toBe('costed by the route');
    expect(
      catalogSourceLabel({
        isCustom: false,
        catalogSource: '2026-03:tblWorkholdingItemPrices:8',
        fromAppliedRoute: true,
      }),
    ).toBe('from the catalog');
  });

  it("opens a saved record on what it is: its catalog row, the route's own tool, a custom item, or nothing chosen", () => {
    expect(
      savedItemChoice({
        catalogSource: '2026-03:tblWorkholdingItemPrices:8',
        fromAppliedRoute: true,
        isCustom: false,
      }),
    ).toBe('2026-03:tblWorkholdingItemPrices:8');
    expect(
      savedItemChoice({ catalogSource: null, fromAppliedRoute: true, isCustom: true }),
    ).toBe(ROUTE_ITEM);
    expect(savedItemChoice({ catalogSource: null, isCustom: true })).toBe(CUSTOM_ITEM);
    expect(savedItemChoice({ catalogSource: null, isCustom: false })).toBe('');
    expect(savedItemChoice(null)).toBe('');
  });

  it("offers a custom item the tooling types its process's catalog holds, and keeps the record's own type when it is none of them", () => {
    const items = [
      { kind: 'Workholding' },
      { kind: 'Cutting tool' },
      { kind: 'Workholding' },
    ];
    expect(toolingTypeOptions(items, '')).toEqual(['Cutting tool', 'Workholding']);
    expect(toolingTypeOptions(items, 'fixture')).toEqual([
      'Cutting tool',
      'Workholding',
      'fixture',
    ]);
    expect(toolingTypeOptions(items, 'workholding')).toEqual([
      'Cutting tool',
      'Workholding',
    ]);
    expect(toolingTypeOptions(undefined, null)).toEqual([]);
    expect(['fixture', 'test_program', 'Workholding', ''].map(toolingTypeLabel)).toEqual([
      'Fixture',
      'Test program',
      'Workholding',
      '',
    ]);
  });

  it('gives a price its table states in another currency as stated, with what it is in US dollars', () => {
    const jaws: ToolingCatalogItem = {
      ...AIR_POPPET,
      id: '2026-03:tblWorkholdingItemPrices:4',
      unitCostUsd: 7.123456,
      listPrice: { amount: 600, currency: 'INR' },
      source: { dataset: '2026-03', table: 'tblWorkholdingItemPrices', row: 4 },
    };
    expect(catalogSourceLine(jaws)).toBe(
      '600 INR (7.1235 USD) each, from tblWorkholdingItemPrices row 5 (2026-03)',
    );
  });

  it("opens on the part's own process: the catalog domain whose label is the part's process group", () => {
    const domains = [
      { key: 'injection_molding', label: 'Plastic Molding' },
      { key: 'die_casting', label: 'Die Casting' },
    ];
    expect(domainForProcessGroup('Plastic Molding', domains)).toBe('injection_molding');
    expect(domainForProcessGroup('plastic molding ', domains)).toBe('injection_molding');
    expect(domainForProcessGroup('Forging', domains)).toBeNull();
    expect(domainForProcessGroup(null, domains)).toBeNull();
  });
});
