import {
  catalogueEntries,
  plainWords,
  searchCatalogue,
  searchWords,
  type CatalogueRow,
} from './process-catalogue-search';

const row = (processGroup: string, process: string, active = true): CatalogueRow => ({
  processGroup,
  process,
  active,
});
const ROWS: CatalogueRow[] = [
  row('Casting', 'Die Casting', false),
  row('Casting', 'PM Molding', false),
  row('Casting', 'Melting', false),
  row('Die Casting', 'High Pressure Die Casting'),
  row('Die Casting', 'Gravity Die Casting'),
  row('Die Casting', 'Trim'),
  row('Sand Casting', 'Pour'),
  row('Sand Casting', 'Shakeout'),
  row('Casting Investment', 'Wax Pattern Molding'),
  row('Casting Investment', 'Metal Pouring'),
  row('Plastic Molding', 'Injection Molding'),
  row('Plastic Molding', 'Injection Molding'),
  row('Plastic Molding', 'Reaction Injection Molding'),
  row('Plastic Molding', 'Compression Molding'),
  row('Composites', 'Vacuum Bag'),
  row('Heat Treatment', 'Vacuum Temper'),
  row('Rapid Prototyping', 'Resin Curing'),
  row('Machining', 'Turning'),
  row('Sheet Plastic', 'Single Station Thermoforming', false),
  row(' ', 'Nameless'),
  row('Machining', ''),
];
const entries = catalogueEntries(ROWS);
const names = (found: { processGroup: string; process: string }[]) =>
  found.map((entry) => `${entry.processGroup} / ${entry.process}`);

describe('the catalogue as its processes', () => {
  it('is one entry a group and process, modelled when any of its rows has a live calculator', () => {
    expect(entries).toHaveLength(18);
    expect(entries.find((entry) => entry.process === 'Injection Molding')).toEqual({
      processGroup: 'Plastic Molding',
      process: 'Injection Molding',
      modelled: true,
    });
    expect(
      entries.find(
        (entry) => entry.processGroup === 'Casting' && entry.process === 'Die Casting',
      )?.modelled,
    ).toBe(false);
    expect(catalogueEntries([row('G', 'P', false), row('G', 'P', true)])).toEqual([
      { processGroup: 'G', process: 'P', modelled: true },
    ]);
  });

  it('reads words in one spelling, and leaves out the ones that say nothing', () => {
    expect(plainWords('Die-Casting (HPDC)')).toBe('die casting hpdc');
    expect(plainWords('Injection Moulding in Aluminium')).toBe(
      'injection molding in aluminum',
    );
    expect(searchWords('the vacuum casting process, Vacuum')).toEqual([
      'vacuum',
      'casting',
    ]);
    expect(searchWords('  ')).toEqual([]);
  });
});

describe('a search of the catalogue', () => {
  it('finds every casting process, the ones named so first and the modelled before the rest', () => {
    const found = searchCatalogue(entries, 'casting', { limit: 12 });
    expect(found.total).toBe(10);
    expect(found.note).toBeUndefined();
    expect(found.unmatched).toEqual([]);
    expect(names(found.processes).slice(0, 3)).toEqual([
      'Die Casting / High Pressure Die Casting',
      'Die Casting / Gravity Die Casting',
      'Casting / Die Casting',
    ]);
    expect(new Set(found.processes.map((entry) => entry.processGroup))).toEqual(
      new Set(['Casting', 'Die Casting', 'Sand Casting', 'Casting Investment']),
    );
  });

  it('says that no process is named "vacuum casting", and what each word is in by itself', () => {
    const found = searchCatalogue(entries, 'vacuum casting', { limit: 12 });
    expect(found.note).toBe(
      'No process is named "vacuum casting": none holds both words. "vacuum" is in Vacuum Bag (Composites), Vacuum Temper (Heat Treatment); ' +
        '"casting" is in 10 processes of 4 groups: Casting, Die Casting, Sand Casting, Casting Investment.',
    );
    expect(found.unmatched).toEqual([]);
    expect(found.total).toBe(12);
    expect(found.processes).toHaveLength(12);
  });

  it('names the words that are in nothing at all', () => {
    const found = searchCatalogue(entries, 'urethane casting', { limit: 3 });
    expect(found.unmatched).toEqual(['urethane']);
    expect(found.note).toMatch(
      /^No process is named "urethane casting": none holds both words\. "urethane" is in no process or group name; "casting" is in 10 processes/,
    );
    expect(found.processes).toHaveLength(3);
    expect(searchCatalogue(entries, 'broaching', { limit: 5 })).toEqual({
      processes: [],
      total: 0,
      unmatched: ['broaching'],
      note: 'No process is named "broaching": "broaching" is in no process or group name.',
    });
  });

  it('matches a part of a word and either spelling', () => {
    expect(
      names(searchCatalogue(entries, 'injection moulding', { limit: 5 }).processes),
    ).toEqual([
      'Plastic Molding / Injection Molding',
      'Plastic Molding / Reaction Injection Molding',
    ]);
    expect(searchCatalogue(entries, 'cast', { limit: 20 }).total).toBe(10);
    expect(names(searchCatalogue(entries, 'reaction', { limit: 5 }).processes)).toEqual([
      'Plastic Molding / Reaction Injection Molding',
    ]);
  });

  it('keeps to one group when asked, lists it when no words are given, and says when the group is not one', () => {
    expect(
      names(
        searchCatalogue(entries, 'molding', { processGroup: 'casting', limit: 5 })
          .processes,
      ),
    ).toEqual(['Casting / PM Molding']);
    expect(
      names(
        searchCatalogue(entries, '', { processGroup: 'Plastic Molding', limit: 2 })
          .processes,
      ),
    ).toEqual([
      'Plastic Molding / Injection Molding',
      'Plastic Molding / Reaction Injection Molding',
    ]);
    expect(
      searchCatalogue(entries, '', { processGroup: 'Plastic Molding', limit: 2 }).total,
    ).toBe(3);
    expect(
      searchCatalogue(entries, 'pour', { processGroup: 'Vacuum Casting', limit: 5 }),
    ).toEqual({
      processes: [],
      total: 0,
      unmatched: [],
      note: 'There is no process group named "Vacuum Casting". The catalogue\'s groups: Casting, Die Casting, Sand Casting, Casting Investment, Plastic Molding, Composites, Heat Treatment, Rapid Prototyping, Machining, Sheet Plastic.',
    });
    expect(
      searchCatalogue(entries, 'vacuum', { processGroup: 'Plastic Molding', limit: 5 })
        .note,
    ).toBe(
      'No process in Plastic Molding is named "vacuum": "vacuum" is in no process or group name.',
    );
  });
});
