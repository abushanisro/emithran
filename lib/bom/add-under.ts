import { BOMItemType } from '@/lib/types/bom.types';

export function addableUnder(parentType: string): BOMItemType[] {
  switch (parentType) {
    case 'assembly':
      return [
        BOMItemType.SUB_ASSEMBLY,
        BOMItemType.CHILD_PART,
        BOMItemType.SPECIFICATION,
      ];
    case 'sub_assembly':
      return [BOMItemType.CHILD_PART, BOMItemType.SPECIFICATION];
    default:
      return [];
  }
}

export const ADD_LABEL: Readonly<Record<BOMItemType, string>> = {
  [BOMItemType.ASSEMBLY]: 'Add assembly',
  [BOMItemType.SUB_ASSEMBLY]: 'Add sub-assembly',
  [BOMItemType.CHILD_PART]: 'Add child part',
  [BOMItemType.SPECIFICATION]: 'Add specification',
};

export const isSpecification = (itemType: string | null | undefined): boolean =>
  itemType === BOMItemType.SPECIFICATION;
