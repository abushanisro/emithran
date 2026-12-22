import {
  classWords,
  compatRules,
  compatVerdict,
  groupsThatMake,
  planRuledOut,
  resolveStatedMaterial,
  whyNotMade,
  type MaterialRow,
} from './process-material-compat';

const row = (
  material_type: string | null,
  material_class: string | null,
  material_group: string | null,
): MaterialRow => ({ material_type, material_class, material_group });

const ROWS: MaterialRow[] = [
  row('Polycarbonate', 'Plastic & Rubber', 'Plastic & Rubber'),
  row('ABS', 'Plastic & Rubber', 'Plastic & Rubber'),
  row('ABS - Extrusion', 'Plastic & Rubber', 'Sheet Plastic'),
  row('Nylon', 'Plastic & Rubber', 'Plastic & Rubber'),
  row('Polypropylene', 'Plastic & Rubber', 'Plastic & Rubber'),
  row('PP - Extrusion Sheet', 'Plastic & Rubber', 'Sheet Plastic'),
  row('Polyurethane', 'Plastic & Rubber', 'Plastic & Rubber'),
  row('Thermoplastic', 'Plastic & Rubber', 'Plastic & Rubber'),
  row('Aluminum', 'Non-Ferrous', 'Die Casting'),
  row('Aluminum', 'Non-Ferrous', 'Casting'),
  row('Aluminum Bronze', 'Non-Ferrous', 'Casting'),
  row('Brass', 'Non-Ferrous', 'Casting'),
  row('Zinc-Aluminum', 'Non-Ferrous', 'Die Casting'),
  row('Magnesium', 'Non-Ferrous', 'Die Casting'),
  row('Lead', 'Non-Ferrous', 'Casting'),
  row('Steel', 'Ferrous', 'Casting'),
  row('Stainless Steel', 'Ferrous', 'Casting'),
  row('Gray Iron', 'Ferrous', 'Sand Casting'),
  row('Galv. Steel', 'Ferrous', 'Ferrous & Non-Ferrous'),
  row('Aluminum', 'Non-Ferrous', 'Ferrous & Non-Ferrous'),
  row('ABS', 'Plastic & Rubber', 'Ferrous & Non-Ferrous'),
  row('Carbon Fibre', null, 'Composites'),
  row(null, 'Ferrous', 'Forging'),
  row('Bronze', 'Non-Ferrous', 'Casting'),
  row('Bronze', 'Ferrous', 'Casting'),
];
const LINKS = [
  { processGroup: 'Casting', materialGroup: 'Casting' },
  { processGroup: 'Die Casting', materialGroup: 'Die Casting' },
  { processGroup: 'Sand Casting', materialGroup: 'Sand Casting' },
  { processGroup: 'Plastic Molding', materialGroup: 'Plastic & Rubber' },
  { processGroup: 'Machining', materialGroup: 'Ferrous & Non-Ferrous' },
  { processGroup: 'Composites', materialGroup: 'Composites' },
  { processGroup: 'Forging', materialGroup: 'Forging' },
];
const rules = compatRules(ROWS, LINKS);
const stated = (text: string | null | undefined) => resolveStatedMaterial(text, rules);

describe('what Master Data says a process group can make', () => {
  it("is the classes of the materials in the group's linked material groups", () => {
    expect([...(rules.classesOf.get('Casting') ?? [])].sort()).toEqual([
      'Ferrous',
      'Non-Ferrous',
    ]);
    expect([...(rules.classesOf.get('Die Casting') ?? [])]).toEqual(['Non-Ferrous']);
    expect([...(rules.classesOf.get('Plastic Molding') ?? [])]).toEqual([
      'Plastic & Rubber',
    ]);
    expect([...(rules.classesOf.get('Machining') ?? [])].sort()).toEqual([
      'Ferrous',
      'Non-Ferrous',
      'Plastic & Rubber',
    ]);
    expect(rules.classesOf.get('Composites')?.size).toBe(0);
  });

  it('knows each material type by its plain name, and leaves out what cannot say a class', () => {
    expect(rules.kinds.get('polycarbonate')).toEqual({
      type: 'Polycarbonate',
      materialClass: 'Plastic & Rubber',
    });
    expect(rules.kinds.get('abs')).toEqual({
      type: 'ABS',
      materialClass: 'Plastic & Rubber',
    });
    expect(rules.kinds.get('pp')).toEqual({
      type: 'PP',
      materialClass: 'Plastic & Rubber',
    });
    expect(rules.kinds.get('zinc aluminum')?.materialClass).toBe('Non-Ferrous');
    expect(rules.kinds.get('galv steel')?.materialClass).toBe('Ferrous');
    expect(rules.kinds.has('bronze')).toBe(false);
    expect(rules.kinds.has('thermoplastic')).toBe(false);
    expect(rules.kinds.has('carbon fibre')).toBe(false);
  });
});

describe('the material a text states', () => {
  it('reads the two drawings of the pack that was costed as an aluminium casting', () => {
    expect(stated('POLY CARBONATE (PC 2805)')).toEqual({
      type: 'Polycarbonate',
      materialClass: 'Plastic & Rubber',
      by: 'name',
    });
    expect(stated('POLY CARBONET(UL94 V0 CERTIFIED)')).toEqual({
      type: 'Polycarbonate',
      materialClass: 'Plastic & Rubber',
      by: 'spelling',
    });
  });

  it('reads a name, the longest one named, in either spelling', () => {
    expect(stated('Aluminum, ANSI 1050A')).toMatchObject({
      type: 'Aluminum',
      materialClass: 'Non-Ferrous',
      by: 'name',
    });
    expect(stated('ALUMINIUM ALLOY 6061-T6')).toMatchObject({
      type: 'Aluminum',
      by: 'name',
    });
    expect(stated('Stainless steel 304')).toMatchObject({
      type: 'Stainless Steel',
      materialClass: 'Ferrous',
    });
    expect(stated('aluminum bronze C954')).toMatchObject({ type: 'Aluminum Bronze' });
    expect(stated('Lead free brass')).toMatchObject({
      type: 'Brass',
      materialClass: 'Non-Ferrous',
    });
    expect(stated('ABS, black, UL94 HB')).toMatchObject({ type: 'ABS' });
  });

  it('reads a standard polymer symbol', () => {
    expect(stated('PC 2805')).toEqual({
      type: 'Polycarbonate',
      materialClass: 'Plastic & Rubber',
      by: 'symbol',
    });
    expect(stated('PA66-GF30')).toMatchObject({ type: 'Nylon', by: 'symbol' });
    expect(stated('PP')).toMatchObject({ materialClass: 'Plastic & Rubber' });
  });

  it('reads a spelling within two letters of exactly one type, and no shorter word that way', () => {
    expect(stated('POLYPROPELENE')).toMatchObject({
      type: 'Polypropylene',
      by: 'spelling',
    });
    expect(stated('magnesum alloy')).toMatchObject({ type: 'Magnesium', by: 'spelling' });
    expect(stated('stell')).toBeNull();
  });

  it('says nothing when the text names no material, or materials of two classes', () => {
    for (const text of [
      '',
      '   ',
      null,
      undefined,
      'REFER NOTE',
      'SS304',
      'AL6061',
      'see BOM',
      'Thermoplastic',
    ])
      expect(stated(text)).toBeNull();
    expect(stated('ABS housing with brass inserts')).toBeNull();
    expect(stated('steel insert moulded in nylon')).toBeNull();
  });
});

describe('whether a process group can make a material', () => {
  const pc = stated('POLY CARBONATE (PC 2805)');
  if (!pc) throw new Error('polycarbonate was not resolved');

  it('rules out a group all of whose materials are of another class', () => {
    expect(compatVerdict(rules, 'Die Casting', 'Plastic & Rubber')).toBe('not_made');
    expect(compatVerdict(rules, 'Casting', 'Plastic & Rubber')).toBe('not_made');
    expect(compatVerdict(rules, 'Plastic Molding', 'Plastic & Rubber')).toBe('made');
    expect(compatVerdict(rules, 'Machining', 'Plastic & Rubber')).toBe('made');
    expect(compatVerdict(rules, 'Plastic Molding', 'Non-Ferrous')).toBe('not_made');
  });

  it('rules nothing out when the group or the material is not known', () => {
    expect(compatVerdict(rules, 'Composites', 'Plastic & Rubber')).toBe('unknown');
    expect(compatVerdict(rules, 'Vacuum Casting', 'Plastic & Rubber')).toBe('unknown');
    expect(compatVerdict(rules, 'Die Casting', null)).toBe('unknown');
    expect(
      compatVerdict({ classesOf: new Map() }, 'Die Casting', 'Plastic & Rubber'),
    ).toBe('unknown');
  });

  it('keeps of a list of groups those that are not ruled out, in their order', () => {
    expect(
      groupsThatMake(
        rules,
        [
          'Casting',
          'Composites',
          'Die Casting',
          'Machining',
          'Plastic Molding',
          'Sand Casting',
        ],
        pc,
      ),
    ).toEqual(['Composites', 'Machining', 'Plastic Molding']);
  });

  it('says why in one sentence a person can check', () => {
    expect(whyNotMade(rules, 'Die Casting', pc)).toBe(
      'Die Casting makes non-ferrous metal parts; Polycarbonate is plastic or rubber.',
    );
    expect(whyNotMade(rules, 'Casting', pc)).toBe(
      'Casting makes ferrous metal and non-ferrous metal parts; Polycarbonate is plastic or rubber.',
    );
    expect(classWords('Plastic & Rubber')).toBe('plastic or rubber');
    expect(classWords('Ceramic')).toBe('ceramic');
  });
});

describe('a plan whose process cannot make its part', () => {
  const LISTED = ['Casting', 'Die Casting', 'Machining', 'Plastic Molding'];
  const pc = stated('POLY CARBONATE (PC 2805)');
  const drawn = pc ? { written: 'POLY CARBONATE (PC 2805)', material: pc } : null;
  const aluminium = { name: 'Aluminum, ANSI 1050A', materialClass: 'Non-Ferrous' };

  it("is refused by the drawing's own material, naming the listed groups that do make it", () => {
    expect(planRuledOut(rules, 'Die Casting', aluminium, drawn, LISTED)).toBe(
      'The drawing states "POLY CARBONATE (PC 2805)", which is Polycarbonate. Die Casting makes non-ferrous metal parts; Polycarbonate is plastic or rubber. ' +
        'Listed process groups that make plastic or rubber parts: Machining, Plastic Molding. When the person asked for a process that is not listed, name the nearest of these and say how it differs.',
    );
  });

  it('is refused by the grade it names when no drawing states a material', () => {
    expect(planRuledOut(rules, 'Plastic Molding', aluminium, null, LISTED)).toBe(
      'Plastic Molding makes plastic or rubber parts; "Aluminum, ANSI 1050A" is non-ferrous metal. Listed process groups that make non-ferrous metal parts: Casting, Die Casting, Machining. ' +
        'Choose one of them, or a grade Plastic Molding can make.',
    );
  });

  it('is accepted when the group makes the material, and when nothing is known', () => {
    expect(
      planRuledOut(
        rules,
        'Plastic Molding',
        { name: 'Generic Polycarbonate', materialClass: 'Plastic & Rubber' },
        drawn,
        LISTED,
      ),
    ).toBeNull();
    expect(planRuledOut(rules, 'Die Casting', aluminium, null, LISTED)).toBeNull();
    expect(
      planRuledOut(
        rules,
        'Composites',
        { name: 'Carbon prepreg', materialClass: null },
        null,
        LISTED,
      ),
    ).toBeNull();
  });
});
