import { describe, expect, it } from 'vitest';

import {
  WORKFLOW_MODULES,
  getModuleProgress,
  getNextModule,
  getPreviousModule,
  isLastWorkflowModule,
  offeredWorkflow,
} from '@/lib/constants/module-workflow';
import { disabledModuleOfPath, parseDisabledModules } from '@/lib/features/modules';

const none = parseDisabledModules('');
const trimmed = parseDisabledModules(
  'benchmarks,vave,vendors,supplier-evaluation,supplier-nomination,production-planning,quality-control,project-reports,database-viewer',
);
const ids = (modules: { id: string }[]) => modules.map((m) => m.id);

describe('the manufacturing workflow strip', () => {
  it('is the whole workflow, in its order, when no module is switched off', () => {
    expect(offeredWorkflow(none)).toEqual(WORKFLOW_MODULES);
    expect(getNextModule('costing', offeredWorkflow(none))?.id).toBe(
      'supplier-evaluation',
    );
    expect(getPreviousModule('supplier-evaluation', offeredWorkflow(none))?.id).toBe(
      'costing',
    );
    expect(getModuleProgress('reports', offeredWorkflow(none))).toBe(100);
    expect(getModuleProgress('bom-module', offeredWorkflow(none))).toBeCloseTo(
      100 / WORKFLOW_MODULES.length,
    );
  });

  it('leaves out the steps of switched-off modules, so no step leads to a page that is not there', () => {
    const offered = offeredWorkflow(trimmed);
    expect(trimmed.size).toBeGreaterThan(0);
    expect(ids(offered)).toEqual([
      'bom-module',
      'bom',
      'process',
      'process-planning',
      'costing',
    ]);
    for (const step of offered)
      expect(
        disabledModuleOfPath(step.route.split('?')[0] ?? '', trimmed),
        step.id,
      ).toBeNull();
  });

  it('ends at the last offered step: nothing comes after costing there, and it counts as all of the workflow', () => {
    const offered = offeredWorkflow(trimmed);
    expect(getNextModule('costing', offered)).toBeNull();
    expect(getPreviousModule('costing', offered)?.id).toBe('process-planning');
    expect(getModuleProgress('costing', offered)).toBe(100);
    expect(getModuleProgress('bom', offered)).toBe(40);
  });

  it('skips a switched-off step in the middle: next and previous join the steps around it', () => {
    const offered = offeredWorkflow(parseDisabledModules('supplier-evaluation'));
    expect(ids(offered)).not.toContain('supplier-evaluation');
    expect(ids(offered)).not.toContain('rfq');
    expect(getNextModule('costing', offered)?.id).toBe('supplier-nomination');
    expect(getPreviousModule('supplier-nomination', offered)?.id).toBe('costing');
  });

  it('knows the last step of the whole workflow from the last step a trimmed installation offers', () => {
    expect(isLastWorkflowModule('reports')).toBe(true);
    expect(isLastWorkflowModule('costing')).toBe(false);
  });

  it('answers nothing for a step it does not know', () => {
    expect(getNextModule('no-such-step', offeredWorkflow(none))).toBeNull();
    expect(getPreviousModule('no-such-step', offeredWorkflow(none))).toBeNull();
    expect(getModuleProgress('no-such-step', offeredWorkflow(none))).toBe(0);
  });
});
