import { describe, expect, it } from 'vitest';

import {
  filterTree,
  highlightParts,
  matchesQuery,
  visibleTreeRows,
} from '@/lib/bom/tree-rows';

interface N {
  id: string;
  children: N[];
}
const n = (id: string, ...children: N[]): N => ({ id, children });
const TREE = [
  n('liner', n('cartridge', n('carriage'), n('housing')), n('chassis', n('rail'))),
];
const ALL = new Set(['liner', 'cartridge', 'chassis']);
const rows = (expanded: ReadonlySet<string>) =>
  visibleTreeRows(TREE, expanded).map((r) => ({
    id: r.node.id,
    depth: r.depth,
    guides: r.guides,
    isLast: r.isLast,
  }));

describe('the rows of the BOM tree and the lines each draws', () => {
  it('depth first, each row knowing which ancestor lines go on past it and whether it closes its branch (└) or not (├)', () => {
    expect(rows(ALL)).toEqual([
      { id: 'liner', depth: 0, guides: [], isLast: true },
      { id: 'cartridge', depth: 1, guides: [], isLast: false },
      { id: 'carriage', depth: 2, guides: [true], isLast: false },
      { id: 'housing', depth: 2, guides: [true], isLast: true },
      { id: 'chassis', depth: 1, guides: [], isLast: true },
      { id: 'rail', depth: 2, guides: [false], isLast: true },
    ]);
  });

  it('a collapsed item hides its subtree; nothing expanded shows the root only', () => {
    expect(rows(new Set(['liner', 'chassis'])).map((r) => r.id)).toEqual([
      'liner',
      'cartridge',
      'chassis',
      'rail',
    ]);
    expect(rows(new Set()).map((r) => r.id)).toEqual(['liner']);
  });
});

describe('the line colours: each row knows the ancestors its lines come down from', () => {
  it('a guide column is drawn by the ancestor whose trunk it is, the connector by the parent', () => {
    const housing = visibleTreeRows(TREE, ALL).find((r) => r.node.id === 'housing')!;
    expect(housing.path.map((p) => p.id)).toEqual(['liner', 'cartridge']);
    expect(visibleTreeRows(TREE, ALL)[0]!.path).toEqual([]);
  });
});

interface Item {
  id: string;
  name: string;
  partNumber: string;
  children: Item[];
}
const it_ = (
  id: string,
  name: string,
  partNumber: string,
  ...children: Item[]
): Item => ({ id, name, partNumber, children });
const BOM = [
  it_(
    'liner',
    'liner',
    'LINER-000000-1',
    it_(
      'cartridge',
      'Cartridge Holder bottom',
      'CARTRIDGE-HOLDER-BOTTO-000000-3',
      it_('carriage', 'R_M-1000-033_CARRIAGE MOUNT', 'R-M-1000-033-CARRIAG-000000-6'),
      it_('housing', 'R_M-1000-032_LEAD NUT HOUSING', 'R-M-1000-032-LEAD-NU-000000-7'),
    ),
    it_('chassis', 'R_M-1000-021_MAIN CHASSIS', 'R-M-1000-021-MAIN-CH-000000-13'),
  ),
];
const search = (q: string) =>
  filterTree(BOM, (n) => matchesQuery(q, n.name, n.partNumber));

describe('searching the BOM by name or part number', () => {
  it('keeps each match with its ancestors (its place in the BOM) and opens the branches to it', () => {
    const r = search('lead nut');
    expect([...r.matches]).toEqual(['housing']);
    expect(r.nodes.map((n) => n.id)).toEqual(['liner']);
    expect(r.nodes[0]!.children.map((n) => n.id)).toEqual(['cartridge']);
    expect(r.nodes[0]!.children[0]!.children.map((n) => n.id)).toEqual(['housing']);
    expect([...r.expand].sort()).toEqual(['cartridge', 'liner']);
  });

  it('matches part numbers too, every word in any order and case; a matching parent keeps all its children', () => {
    expect([...search('000000-13').matches]).toEqual(['chassis']);
    expect([...search('MOUNT carriage').matches]).toEqual(['carriage']);
    const holder = search('cartridge holder');
    expect(holder.nodes[0]!.children[0]!.children.map((n) => n.id)).toEqual([
      'carriage',
      'housing',
    ]);
  });

  it('no match: nothing left; an empty search matches everything', () => {
    expect(search('bracket')).toMatchObject({
      nodes: [],
      matches: new Set(),
      expand: new Set(),
    });
    expect(matchesQuery('  ', 'anything')).toBe(true);
  });

  it('marks the matched words in the text', () => {
    expect(highlightParts('R_M-1000-032_LEAD NUT HOUSING', 'lead housing')).toEqual([
      ['R_M-1000-032_', false],
      ['LEAD', true],
      [' NUT ', false],
      ['HOUSING', true],
    ]);
    expect(highlightParts('liner', '')).toEqual([['liner', false]]);
  });
});
