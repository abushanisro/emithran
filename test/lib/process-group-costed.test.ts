import { describe, expect, it } from 'vitest';

import {
  MACHINED_FAMILY_HINT,
  familyToProcessGroupLabel,
  isCostedProcessGroup,
  processGroupOptionLabel,
  processGroupToFamilyHint,
  routingFamilyOf,
} from '@/lib/features/process-group';

describe('process groups with a cost model', () => {
  it.each([
    'Sheet Metal',
    'Machining',
    'Plastic Molding',
    'Die Casting',
    'Sand Casting',
    'Casting Investment',
    'Sheet Metal - Hydroforming',
    'Sheet Metal Roll Forming',
    'Casting',
    'Forging',
    'Powder Metal',
    'Additive Manufacturing',
    'Bar and Tube Fabrication',
    'Assembly',
    'Assembly Molding',
    'Part Assembly',
    'PCB',
    'Rapid Prototyping',
    'Roto & Blow Molding',
  ])('%s is costed', (group) => {
    expect(isCostedProcessGroup(group)).toBe(true);
    expect(processGroupOptionLabel(group)).toBe(group);
  });

  it.each(['Sheet Plastic'])('%s is not, and its option says so', (group) => {
    expect(isCostedProcessGroup(group)).toBe(false);
    expect(processGroupOptionLabel(group)).toBe(`${group} (not costed yet)`);
  });

  it('no process chosen is not a costed one', () => {
    expect(isCostedProcessGroup(null)).toBe(false);
    expect(isCostedProcessGroup('')).toBe(false);
  });

  it('a Casting part is analysed as a die casting, a hydroformed one as sheet metal; a process with no cost model as nothing', () => {
    expect(processGroupToFamilyHint('Casting')).toBe('die_cast');
    expect(processGroupToFamilyHint('Sheet Metal - Hydroforming')).toBe('sheet_metal');
    expect(processGroupToFamilyHint('Sheet Metal Roll Forming')).toBe('sheet_metal');
    expect(processGroupToFamilyHint('Sand Casting')).toBe('sand_cast');
    expect(processGroupToFamilyHint('Forging')).toBe('forged');
    expect(processGroupToFamilyHint('Powder Metal')).toBe('powder_metal');
    expect(processGroupToFamilyHint('Composites')).toBe('composite');
    expect(processGroupToFamilyHint('Additive Manufacturing')).toBe('additive');
    expect(processGroupToFamilyHint('Bar and Tube Fabrication')).toBe('bar_tube');
    expect(processGroupToFamilyHint('Rapid Prototyping')).toBe('additive');
    expect(processGroupToFamilyHint('Roto & Blow Molding')).toBe('roto_blow');
    expect(processGroupToFamilyHint('Sheet Plastic')).toBeUndefined();
    expect(processGroupToFamilyHint('Assembly')).toBeUndefined();
    expect(processGroupToFamilyHint('Part Assembly')).toBeUndefined();
    expect(processGroupToFamilyHint('PCB')).toBe('pcb');
    expect(processGroupToFamilyHint('Assembly Molding')).toBe('plastic_molded');
  });

  it('a Machining part is analysed as a machined part, the geometry picking the family; a process of one family still names it', () => {
    expect(processGroupToFamilyHint('Machining')).toBe('machined');
    expect(processGroupToFamilyHint('Stock Machining')).toBe('machined');
    expect(isCostedProcessGroup('Stock Machining')).toBe(true);
    expect(processGroupOptionLabel('Stock Machining')).toBe('Stock Machining');
    expect(processGroupToFamilyHint('2-Model Machining')).toBe('two_model');
    expect(processGroupToFamilyHint('Multi-Spindle Machining')).toBe('turned');
    expect(processGroupToFamilyHint('Sheet Metal')).toBe('sheet_metal');
    expect(familyToProcessGroupLabel(MACHINED_FAMILY_HINT)).toBeNull();
  });

  it("the Workflow Builder lists an assembly's or a weldment's routes by the family it is costed as, any other part's by its CAD family", () => {
    expect(routingFamilyOf('milled', 'part_assembly')).toBe('part_assembly');
    expect(routingFamilyOf(null, 'assembly')).toBe('assembly');
    expect(routingFamilyOf('sheet_metal', 'pcb')).toBe('pcb');
    expect(routingFamilyOf('die_cast', 'sand_cast')).toBe('die_cast');
    expect(routingFamilyOf('milled', undefined)).toBe('milled');
    expect(routingFamilyOf(undefined, undefined)).toBeNull();
  });

  it("a hydroformed part (analysed as sheet metal) lists its Process's complete routes, not the sheet-metal cut-then-form builder", () => {
    expect(
      routingFamilyOf('sheet_metal', 'sheet_metal', 'Sheet Metal - Hydroforming'),
    ).toBe('hydroforming');
    expect(
      routingFamilyOf('sheet_metal', 'sheet_metal', 'Sheet Metal Roll Forming'),
    ).toBe('roll_forming');
    expect(routingFamilyOf('sheet_metal', 'sheet_metal', 'Sheet Metal')).toBe(
      'sheet_metal',
    );
    expect(routingFamilyOf('sheet_metal', 'sheet_metal', null)).toBe('sheet_metal');
  });
});
