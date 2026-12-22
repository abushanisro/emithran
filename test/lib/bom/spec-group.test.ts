import { describe, expect, it } from 'vitest';

import {
  foldSpecifications,
  isSpecGroupId,
  SPEC_GROUP,
  specGroupId,
  withSpecificationsCounted,
} from '@/lib/bom/spec-group';

interface N {
  id: string;
  itemType: string;
  children: N[];
}
const n = (id: string, itemType: string, children: N[] = []): N => ({
  id,
  itemType,
  children,
});
const group = (parent: N, specs: N[]): N => ({
  id: specGroupId(parent.id),
  itemType: SPEC_GROUP,
  children: specs,
});

describe("an assembly's specifications, folded into one line inside it", () => {
  it('moves them after the parts, into one line per parent, at every level', () => {
    const tree = [
      n('housing', 'assembly', [
        n('anodize', 'specification'),
        n('body', 'child_part'),
        n('sub', 'sub_assembly', [n('pin', 'child_part'), n('clean', 'specification')]),
        n('packaging', 'specification'),
      ]),
    ];
    const housing = foldSpecifications(tree, group)[0];
    const ids = (node: N | undefined) => node?.children.map((c) => c.id);
    expect(ids(housing)).toEqual(['body', 'sub', 'specs:housing']);
    expect(ids(housing?.children[2])).toEqual(['anodize', 'packaging']);
    expect(ids(housing?.children[1])).toEqual(['pin', 'specs:sub']);
    expect(isSpecGroupId('specs:housing')).toBe(true);
    expect(isSpecGroupId('body')).toBe(false);
  });

  it('leaves a parent with no specifications, and a specification with no parent, as they are', () => {
    const tree = [
      n('liner', 'assembly', [n('body', 'child_part')]),
      n('loose spec', 'specification'),
    ];
    expect(foldSpecifications(tree, group)).toEqual(tree);
  });

  it('in the card tree, counts them on their assembly instead of drawing a card for each', () => {
    const tree = [
      n('housing', 'assembly', [
        n('body', 'child_part'),
        n('anodize', 'specification'),
        n('clean', 'specification'),
      ]),
    ];
    const housing = withSpecificationsCounted(tree)[0];
    expect(housing?.children.map((c) => c.id)).toEqual(['body']);
    expect(housing?.specCount).toBe(2);
    expect(
      withSpecificationsCounted([n('liner', 'assembly', [n('body', 'child_part')])])[0]
        ?.specCount,
    ).toBeUndefined();
  });
});
