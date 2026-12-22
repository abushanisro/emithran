import { describe, expect, it } from 'vitest';

import {
  getProjectNavTabs,
  isProjectNavTabActive,
} from '@/components/features/projects/ProjectNav';
import { parseDisabledModules } from '@/lib/features/modules';

const id = 'p1';
const tabs = getProjectNavTabs(id);
const activeLabels = (pathname: string) =>
  tabs.filter((tab) => isProjectNavTabActive(tab, pathname)).map((tab) => tab.label);

describe('ProjectNav', () => {
  it('keeps the hrefs the overview page already used', () => {
    expect(tabs.map((t) => t.href)).toEqual([
      '/projects/p1',
      '/bom?projectId=p1',
      '/projects/p1/process-planning',
      '/projects/p1/rfq',
      '/projects/p1/supplier-evaluation',
      '/projects/p1/supplier-nomination',
      '/projects/p1/production-planning',
      '/projects/p1/quality-control',
      '/projects/p1/reports',
    ]);
  });

  it('marks exactly one tab active per project page', () => {
    expect(activeLabels('/projects/p1')).toEqual(['Overview']);
    expect(activeLabels('/projects/p1/rfq/quotes')).toEqual(['RFQ']);
    expect(activeLabels('/projects/p1/quality-control/abc')).toEqual(['Quality']);
    expect(activeLabels('/projects/p1/bom/b1')).toEqual(['BOM']);
    expect(activeLabels('/bom')).toEqual(['BOM']);
  });

  it('does not match look-alike prefixes', () => {
    expect(activeLabels('/projects/p1/rfqx')).toEqual([]);
    expect(activeLabels('/projects/p10')).toEqual([]);
  });

  describe('where modules are switched off', () => {
    const labels = (disabled: string) =>
      getProjectNavTabs(id, parseDisabledModules(disabled)).map((t) => t.label);

    it('shows every tab when none is', () => {
      expect(labels('')).toEqual(tabs.map((t) => t.label));
    });

    it('leaves out the tabs of one module and keeps the rest in order: RFQ goes with supplier evaluation', () => {
      expect(labels('supplier-evaluation')).toEqual([
        'Overview',
        'BOM',
        'Process Planning',
        'Nomination',
        'Production',
        'Quality',
        'Reports',
      ]);
      expect(labels('project-reports')).not.toContain('Reports');
      expect(labels('quality-control')).not.toContain('Quality');
    });

    it('keeps Overview, BOM and Process Planning whatever is switched off: they belong to no optional module', () => {
      const everything =
        'benchmarks,vave,vendors,supplier-evaluation,supplier-nomination,production-planning,quality-control,project-reports,database-viewer,calculators';
      expect(labels(everything)).toEqual(['Overview', 'BOM', 'Process Planning']);
    });

    it('is not affected by modules that have no project tab', () => {
      expect(labels('vave,vendors,benchmarks,calculators,database-viewer')).toEqual(
        tabs.map((t) => t.label),
      );
    });
  });
});
