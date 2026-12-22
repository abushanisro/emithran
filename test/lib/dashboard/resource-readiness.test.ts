import { describe, expect, it } from 'vitest';

import { offeredModules, resourceReadiness } from '@/lib/dashboard/resource-readiness';
import { parseDisabledModules } from '@/lib/features/modules';

const ALL_ON = parseDisabledModules(undefined);
const NO_VENDORS = parseDisabledModules('vendors');

describe('the master-data part of the dashboard readiness score', () => {
  it('with vendors is what it always was: vendors 8, raw materials 8, machines 7, labour rates 7, out of 30', () => {
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 0, machines: 0, labourRates: 0 },
        ALL_ON,
      ),
    ).toBe(0);
    expect(
      resourceReadiness(
        { vendors: 3, rawMaterials: 0, machines: 0, labourRates: 0 },
        ALL_ON,
      ),
    ).toBe(8);
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 12, machines: 0, labourRates: 0 },
        ALL_ON,
      ),
    ).toBe(8);
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 0, machines: 40, labourRates: 0 },
        ALL_ON,
      ),
    ).toBe(7);
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 0, machines: 0, labourRates: 5 },
        ALL_ON,
      ),
    ).toBe(7);
    expect(
      resourceReadiness(
        { vendors: 3, rawMaterials: 12, machines: 40, labourRates: 5 },
        ALL_ON,
      ),
    ).toBe(30);
  });

  it('where vendors are switched off, the three kinds that remain share the 30, so a full score is still reachable', () => {
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 12, machines: 40, labourRates: 5 },
        NO_VENDORS,
      ),
    ).toBe(30);
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 12, machines: 0, labourRates: 0 },
        NO_VENDORS,
      ),
    ).toBe(10);
    expect(
      resourceReadiness(
        { vendors: 0, rawMaterials: 12, machines: 40, labourRates: 0 },
        NO_VENDORS,
      ),
    ).toBe(20);
    expect(
      resourceReadiness(
        { vendors: 9, rawMaterials: 0, machines: 0, labourRates: 0 },
        NO_VENDORS,
      ),
    ).toBe(0);
  });
});

describe('the dashboard module rows', () => {
  const rows = [
    { id: 'bom' },
    { id: 'process-planning' },
    { id: 'supplier-evaluation' },
    { id: 'supplier-nomination' },
    { id: 'production-planning' },
    { id: 'quality-control' },
  ];

  it('are all offered when no module is switched off', () => {
    expect(offeredModules(rows, ALL_ON)).toEqual(rows);
  });

  it('leave out the rows of switched-off modules; BOM and process planning are not modules that can be switched off', () => {
    const off = parseDisabledModules(
      'supplier-evaluation, supplier-nomination, production-planning, quality-control, vendors, vave',
    );
    expect(offeredModules(rows, off).map((r) => r.id)).toEqual([
      'bom',
      'process-planning',
    ]);
    expect(
      offeredModules(rows, parseDisabledModules('quality-control')).map((r) => r.id),
    ).toEqual([
      'bom',
      'process-planning',
      'supplier-evaluation',
      'supplier-nomination',
      'production-planning',
    ]);
  });
});
