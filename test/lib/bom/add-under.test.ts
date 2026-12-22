import { describe, expect, it } from 'vitest';

import { ADD_LABEL, addableUnder, isSpecification } from '@/lib/bom/add-under';
import { BOMItemType } from '@/lib/types/bom.types';

describe('what can be added under a BOM item', () => {
  it('an assembly takes a sub-assembly, a child part or a specification', () => {
    expect(addableUnder('assembly')).toEqual([
      BOMItemType.SUB_ASSEMBLY,
      BOMItemType.CHILD_PART,
      BOMItemType.SPECIFICATION,
    ]);
  });

  it('a sub-assembly takes a child part or a specification', () => {
    expect(addableUnder('sub_assembly')).toEqual([
      BOMItemType.CHILD_PART,
      BOMItemType.SPECIFICATION,
    ]);
  });

  it('nothing goes under a child part, a specification or an unknown type', () => {
    expect(addableUnder('child_part')).toEqual([]);
    expect(addableUnder('specification')).toEqual([]);
    expect(addableUnder('something_else')).toEqual([]);
  });

  it('every type the menu can offer has its words', () => {
    for (const parent of ['assembly', 'sub_assembly']) {
      for (const type of addableUnder(parent)) expect(ADD_LABEL[type]).toMatch(/^Add /);
    }
    expect(ADD_LABEL[BOMItemType.SPECIFICATION]).toBe('Add specification');
  });

  it('knows a specification from a part', () => {
    expect(isSpecification('specification')).toBe(true);
    expect(isSpecification('child_part')).toBe(false);
    expect(isSpecification(null)).toBe(false);
  });
});
