import { describe, expect, it } from 'vitest';

import {
  OPTIONAL_MODULES,
  disabledModuleOfPath,
  isModuleEnabled,
  isProcessGroupInScope,
  parseDisabledModules,
} from '@/lib/features/modules';

describe('optional modules', () => {
  const off = parseDisabledModules('vave, vendors, quality-control, supplier-nomination');

  it('switches nothing off by default and rejects unknown names', () => {
    expect(parseDisabledModules(undefined).size).toBe(0);
    expect(() => parseDisabledModules('vave,vaev')).toThrow('vaev');
  });

  it('finds the disabled module of a page or Next API path', () => {
    expect(disabledModuleOfPath('/vave', off)).toBe('vave');
    expect(disabledModuleOfPath('/vendors/123', off)).toBe('vendors');
    expect(disabledModuleOfPath('/projects/p1/quality-control', off)).toBe(
      'quality-control',
    );
    expect(disabledModuleOfPath('/projects/p1/quality-control/i7', off)).toBe(
      'quality-control',
    );
    expect(disabledModuleOfPath('/projects/p1/supplier-nomination', off)).toBe(
      'supplier-nomination',
    );
    expect(disabledModuleOfPath('/supplier-nominations', off)).toBe(
      'supplier-nomination',
    );
  });

  it('the drawing reader of the BOM item dialog stays, whatever its path says: it is not part of VAVE', () => {
    expect(disabledModuleOfPath('/api/vave/drawing-analysis', off)).toBeNull();
    expect(
      disabledModuleOfPath(
        '/api/vave/drawing-analysis',
        parseDisabledModules(OPTIONAL_MODULES.join(',')),
      ),
    ).toBeNull();
  });

  it("the app's own API routes that serve quality control only go with it", () => {
    for (const route of ['/api/extract-inspection-table']) {
      expect(disabledModuleOfPath(route, off)).toBe('quality-control');
      expect(disabledModuleOfPath(route, parseDisabledModules('vave'))).toBeNull();
    }
  });

  it('requests for quotation go with supplier evaluation, project reports and the database viewer are modules of their own', () => {
    const supplier = parseDisabledModules(
      'supplier-evaluation, project-reports, database-viewer',
    );
    expect(disabledModuleOfPath('/projects/p1/rfq', supplier)).toBe(
      'supplier-evaluation',
    );
    expect(disabledModuleOfPath('/projects/p1/rfq/quotes', supplier)).toBe(
      'supplier-evaluation',
    );
    expect(disabledModuleOfPath('/projects/p1/supplier-evaluation', supplier)).toBe(
      'supplier-evaluation',
    );
    expect(disabledModuleOfPath('/supplier-evaluation', supplier)).toBe(
      'supplier-evaluation',
    );
    expect(disabledModuleOfPath('/projects/p1/reports', supplier)).toBe(
      'project-reports',
    );
    expect(disabledModuleOfPath('/database-viewer', supplier)).toBe('database-viewer');
  });

  it('a page name means its module only where that module\'s pages are: a project called "vave" or a BOM page is untouched', () => {
    const all = parseDisabledModules(OPTIONAL_MODULES.join(','));
    expect(disabledModuleOfPath('/projects/vave', all)).toBeNull();
    expect(
      disabledModuleOfPath(
        '/projects/p1/bom/b1/items/i1/manufacturing-intelligence',
        all,
      ),
    ).toBeNull();
    expect(disabledModuleOfPath('/projects/p1/process-planning', all)).toBeNull();
    expect(disabledModuleOfPath('/reports', all)).toBeNull();
    expect(disabledModuleOfPath('/rfq', all)).toBeNull();
    for (const kept of [
      '/',
      '/new',
      '/projects',
      '/bom',
      '/raw-materials',
      '/hr-rates',
      '/process',
      '/settings',
      '/api/v1/vendors',
      '/api/cad',
      '/api/file-proxy',
    ]) {
      expect(disabledModuleOfPath(kept, all)).toBeNull();
    }
  });

  it("the Calculators page can be hidden; nothing of the app's own API goes with it", () => {
    const calculators = parseDisabledModules('calculators');
    expect(disabledModuleOfPath('/calculators', calculators)).toBe('calculators');
    expect(disabledModuleOfPath('/calculators/builder/c1', calculators)).toBe(
      'calculators',
    );
    expect(disabledModuleOfPath('/api/v1/calculators', calculators)).toBeNull();
  });

  it('leaves everything else alone', () => {
    expect(disabledModuleOfPath('/projects/p1/bom', off)).toBeNull();
    expect(disabledModuleOfPath('/benchmarks', off)).toBeNull();
    expect(disabledModuleOfPath('/', off)).toBeNull();
    expect(disabledModuleOfPath('/vave', new Set())).toBeNull();
    expect(isModuleEnabled('vave', off)).toBe(false);
    expect(isModuleEnabled('benchmarks', off)).toBe(true);
  });
});

describe('process group scope', () => {
  it('shows every group when no scope is set', () => {
    expect(isProcessGroupInScope('Sheet Metal', [])).toBe(true);
  });

  it('shows only the scoped groups', () => {
    expect(isProcessGroupInScope('Machining', ['Machining', 'Forging'])).toBe(true);
    expect(isProcessGroupInScope('Forging', ['Machining', 'Forging'])).toBe(true);
    expect(isProcessGroupInScope('Sheet Metal', ['Machining', 'Forging'])).toBe(false);
    expect(isProcessGroupInScope(undefined, ['Machining'])).toBe(false);
  });
});
