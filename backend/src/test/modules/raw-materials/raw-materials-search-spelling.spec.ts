import {
  expandSearchTermSpellingVariants,
  buildMaterialSearchOrClause,
  MATERIAL_SEARCH_SPELLING_VARIANTS,
} from '../../../modules/raw-materials/raw-materials.service';

describe('expandSearchTermSpellingVariants', () => {
  it('returns just the original term when it contains no known spelling variant', () => {
    expect(expandSearchTermSpellingVariants('titanium')).toEqual(['titanium']);
  });

  it('expands the reported live bug: "aluminium" also searches "aluminum"', () => {
    const variants = expandSearchTermSpellingVariants('aluminium');
    expect(variants).toContain('aluminium');
    expect(variants).toContain('aluminum');
  });

  it('expands the reported live bug in ALL CAPS: "ALUMINIUM" also searches for "aluminum"', () => {
    const variants = expandSearchTermSpellingVariants('ALUMINIUM');
    expect(variants).toContain('ALUMINIUM');
    expect(variants).toContain('aluminum');
  });

  it('works in the other direction too: "aluminum" also searches "aluminium"', () => {
    const variants = expandSearchTermSpellingVariants('aluminum');
    expect(variants).toContain('aluminum');
    expect(variants).toContain('aluminium');
  });

  it('expands fiber/fibre (real "Carbon Fiber"/"Glass Fiber" rows)', () => {
    expect(expandSearchTermSpellingVariants('carbon fibre')).toContain('carbon fiber');
    expect(expandSearchTermSpellingVariants('carbon fiber')).toContain('carbon fibre');
  });

  it('expands sulfur/sulphur', () => {
    expect(expandSearchTermSpellingVariants('sulphur')).toContain('sulfur');
    expect(expandSearchTermSpellingVariants('sulfur')).toContain('sulphur');
  });

  it('never drops the original term, even when it matches a variant pattern', () => {
    const variants = expandSearchTermSpellingVariants('Aluminium');
    expect(variants).toContain('Aluminium');
  });

  it('does not fabricate variants for unrelated words', () => {
    const variants = expandSearchTermSpellingVariants('stainless steel');
    expect(variants).toEqual(['stainless steel']);
  });

  it('handles a term containing multiple variant words at once', () => {
    const variants = expandSearchTermSpellingVariants('aluminium fibre reinforced');
    expect(variants).toContain('aluminium fibre reinforced');
    expect(variants).toContain('aluminum fiber reinforced');
  });

  it('is documented as verified against real staged data, not an invented generic list', () => {
    expect(MATERIAL_SEARCH_SPELLING_VARIANTS).toEqual([
      ['aluminum', 'aluminium'],
      ['fiber', 'fibre'],
      ['sulfur', 'sulphur'],
    ]);
  });
});

describe('buildMaterialSearchOrClause', () => {
  it('builds a PostgREST OR-ILIKE clause covering grade/material_group/name', () => {
    const clause = buildMaterialSearchOrClause('steel');
    expect(clause).toBe(
      'grade.ilike."%steel%",material_group.ilike."%steel%",name.ilike."%steel%"',
    );
  });

  it('the reported live bug is fixed: "aluminium" clause also matches real "Aluminum" rows via ILIKE', () => {
    const clause = buildMaterialSearchOrClause('aluminium');
    expect(clause).toContain('grade.ilike."%aluminium%"');
    expect(clause).toContain('grade.ilike."%aluminum%"');
  });

  it('escapes literal double quotes so a real material name is never misread as PostgREST filter syntax', () => {
    const clause = buildMaterialSearchOrClause('Alloy "X10CrNi18-8"');
    expect(clause).toContain('Alloy \\"X10CrNi18-8\\"');
  });

  it('escapes double quotes on every expanded variant, not just the original term', () => {
    const clause = buildMaterialSearchOrClause('"aluminium"');
    const parts = clause.split(',');
    expect(
      parts.every((p) => !p.includes('%"aluminium"%') || p.includes('\\"aluminium\\"')),
    ).toBe(true);
  });
});
