import { describe, it, expect } from 'vitest';
import { findDuplicateOperation } from '@/lib/processCatalog/line-identity';
import {
  effectiveOperation,
  liveOperationOptions,
  operationChoices,
  resolveSavedOperation,
} from '@/lib/processCatalog/live-operation-options';

const inspection = {
  process: 'Inspection',
  machineClass: 'cmm',
  cycleTimeMin: 0.32,
  featureBreakdown: [{ name: 'Hole diameter ×4' }, { name: 'Flatness ×1' }],
};
const roughTurning = {
  process: 'Rough Turning',
  machineClass: 'cnc_lathe',
  cycleTimeMin: 1.2,
};
const finishTurning = {
  process: 'Finish Turning',
  machineClass: 'cnc_lathe',
  cycleTimeMin: 0.8,
};

describe('liveOperationOptions', () => {
  it('offers the line itself, valued by its engine name — the identity every writer saves', () => {
    const [op] = liveOperationOptions([inspection], new Set(['cmm']), new Map());
    expect(op).toEqual({
      value: 'Inspection',
      label: 'Inspection',
      detail: 'Hole diameter ×4, Flatness ×1',
      cycleTimeMin: 0.32,
      lineProcess: 'Inspection',
    });
  });

  it('never offers a feature-breakdown entry as an operation of its own', () => {
    const values = liveOperationOptions([inspection], new Set(['cmm']), new Map()).map(
      (o) => o.value,
    );
    expect(values).toEqual(['Inspection']);
  });

  it('keeps distinct lines on one machine class distinct', () => {
    const values = liveOperationOptions(
      [roughTurning, finishTurning],
      new Set(['cnc_lathe']),
      new Map(),
    ).map((o) => o.value);
    expect(values).toEqual(['Finish Turning', 'Rough Turning']);
  });

  it('only lists lines on the chosen category machine classes', () => {
    expect(
      liveOperationOptions(
        [inspection, roughTurning],
        new Set(['cnc_lathe']),
        new Map(),
      ).map((o) => o.value),
    ).toEqual(['Rough Turning']);
  });

  it('adds the catalog feature type to the label, not to the value', () => {
    const [op] = liveOperationOptions(
      [roughTurning],
      new Set(['cnc_lathe']),
      new Map([['Rough Turning', 'Ring']]),
    );
    expect(op!.value).toBe('Rough Turning');
    expect(op!.label).toBe('Rough Turning // Ring');
  });

  it('a line that performs several catalog operations offers each one, sharing the line', () => {
    const hpdc = {
      process: 'High Pressure Die Casting',
      machineClass: 'die_casting_high_pressure_die_casting',
      cycleTimeMin: 1.14,
      featureBreakdown: [{ name: 'Fill' }, { name: 'Solidification' }],
      featureOperations: [
        {
          operation: 'No Coring',
          featureType: 'SimpleHole',
          instances: Array.from({ length: 17 }, () => ({})),
        },
        { operation: 'As Cast', featureType: 'Void', instances: [{}, {}, {}] },
      ],
    };
    const opts = liveOperationOptions(
      [hpdc],
      new Set(['die_casting_high_pressure_die_casting']),
      new Map(),
    );
    expect(opts.map((o) => o.value)).toEqual([
      'As Cast // Void',
      'No Coring // SimpleHole',
    ]);
    expect(opts.map((o) => o.label)).toEqual([
      'As Cast // Void [3]',
      'No Coring // SimpleHole [17]',
    ]);
    expect(
      opts.every(
        (o) => o.lineProcess === 'High Pressure Die Casting' && o.cycleTimeMin === 0,
      ),
    ).toBe(true);
    expect(
      resolveSavedOperation(
        [hpdc],
        'High Pressure Die Casting',
        'die_casting_high_pressure_die_casting',
      ),
    ).toBe('High Pressure Die Casting');
    expect(
      resolveSavedOperation(
        [hpdc],
        'As Cast // Void',
        'die_casting_high_pressure_die_casting',
      ),
    ).toBe('As Cast // Void');
  });
});

describe('resolveSavedOperation', () => {
  it('keeps a saved name a live line still has', () => {
    expect(
      resolveSavedOperation([roughTurning, finishTurning], 'Finish Turning', 'cnc_lathe'),
    ).toBe('Finish Turning');
  });

  it('maps a legacy catalog name to the one live line on its machine class', () => {
    expect(
      resolveSavedOperation([inspection, roughTurning], 'CMM Inspection', 'cmm'),
    ).toBe('Inspection');
  });

  it('does not guess between several live lines on the class', () => {
    expect(
      resolveSavedOperation([roughTurning, finishTurning], 'Turning', 'cnc_lathe'),
    ).toBe('Turning');
  });
});

describe('liveOperationOptions — sheet-metal catalog operations', () => {
  const group = (featureType: string, count: number, status = 'resolved') => ({
    operations: ['Deslag'],
    featureType,
    count,
    status,
  });
  const deburring = {
    process: 'Finishing',
    machineClass: 'deburring',
    cycleTimeMin: 0.84,
    catalogOperations: [
      group('Blank', 3),
      group('ComplexHole', 3),
      group('SimpleHole', 60),
      group('SimpleHole', 6),
      group('SimpleHole', 7),
      group('SimpleHole', 11),
      group('SimpleHole', 11),
      group('SimpleHole', 6),
      group('SimpleHole', 1),
      group('SimpleHole', 2),
      group('SimpleHole', 3),
      group('SimpleHole', 5),
      group('SimpleHole', 3),
      group('SimpleHole', 8),
      group('SimpleHole', 1),
    ],
  };

  it('offers the catalog operation on each feature, not the line name', () => {
    const opts = liveOperationOptions([deburring], new Set(['deburring']), new Map());
    expect(opts.map((o) => o.value)).toEqual([
      'Deslag // Blank',
      'Deslag // ComplexHole',
      'Deslag // SimpleHole',
    ]);
    expect(opts.map((o) => o.label)).toEqual([
      'Deslag // Blank [3]',
      'Deslag // ComplexHole [3]',
      'Deslag // SimpleHole [124]',
    ]);
    expect(opts.every((o) => o.lineProcess === 'Finishing' && o.cycleTimeMin === 0)).toBe(
      true,
    );
  });

  it('keeps several candidate operations together and leaves out an infeasible group', () => {
    const turret = {
      process: 'Turret Punching',
      machineClass: 'turret_punch',
      cycleTimeMin: 1,
      catalogOperations: [
        {
          operations: ['Nibbling', 'Punching'],
          featureType: 'Blank',
          count: 1,
          status: 'undecided',
        },
        { operations: [], featureType: 'Lance', count: 2, status: 'infeasible' },
      ],
    };
    expect(
      liveOperationOptions([turret], new Set(['turret_punch']), new Map()).map(
        (o) => o.value,
      ),
    ).toEqual(['Nibbling or Punching // Blank']);
  });

  it('a line without catalog operations is still offered by its engine name', () => {
    const inspectionLine = {
      process: 'Inspection',
      machineClass: 'cmm',
      cycleTimeMin: 0.32,
    };
    expect(
      liveOperationOptions([inspectionLine], new Set(['cmm']), new Map()).map(
        (o) => o.value,
      ),
    ).toEqual(['Inspection']);
  });

  it('a line saved under its own name keeps it (never a blank Operation); a catalog operation is kept as saved', () => {
    expect(resolveSavedOperation([deburring], 'Finishing', 'deburring')).toBe(
      'Finishing',
    );
    expect(resolveSavedOperation([deburring], 'Deslag // SimpleHole', 'deburring')).toBe(
      'Deslag // SimpleHole',
    );
  });
});

describe('effectiveOperation', () => {
  const options = [{ value: 'Inspection' }, { value: 'Deslag // SimpleHole' }];

  it('shows the line saved operation as soon as it applies and is offered, with no pick made', () => {
    expect(
      effectiveOperation({
        choice: null,
        options,
        savedOperation: 'Inspection',
        savedApplies: true,
      }),
    ).toBe('Inspection');
  });

  it('is blank only while the saved operation does not apply (the line moved to another machine class)', () => {
    expect(
      effectiveOperation({
        choice: null,
        options,
        savedOperation: 'Inspection',
        savedApplies: false,
      }),
    ).toBe('');
  });

  it('the engineer pick wins while it is offered, and falls back to the saved one when it is not', () => {
    expect(
      effectiveOperation({
        choice: 'Deslag // SimpleHole',
        options,
        savedOperation: 'Inspection',
        savedApplies: true,
      }),
    ).toBe('Deslag // SimpleHole');
    expect(
      effectiveOperation({
        choice: 'Gone',
        options,
        savedOperation: 'Inspection',
        savedApplies: true,
      }),
    ).toBe('Inspection');
  });

  it('is a pure function of its inputs: the same inputs give the same answer in any order of loading', () => {
    const settled = {
      choice: null,
      options,
      savedOperation: 'Inspection',
      savedApplies: true,
    };
    const loading = {
      ...settled,
      options: [] as Array<{ value: string }>,
      savedApplies: false,
    };
    expect(effectiveOperation(loading)).toBe('');
    expect(effectiveOperation(settled)).toBe('Inspection');
  });
});

describe('liveOperationOptions with the category catalog', () => {
  const injection = {
    process: 'Injection Molding',
    machineClass: 'injection_molding',
    cycleTimeMin: 0.16,
  };
  const catalog = [
    { operationCategory: 'As Molded', featureType: 'Rib' },
    { operationCategory: 'HoleSideCore', featureType: 'SimpleHole' },
    { operationCategory: 'Slides', featureType: 'Undercut' },
    { operationCategory: 'As Molded', featureType: 'Rib' },
    { operationCategory: null, featureType: 'Rib' },
  ];

  it('lists the whole catalog of the category after the operations this part needs, each once', () => {
    const opts = liveOperationOptions(
      [injection],
      new Set(['injection_molding']),
      new Map(),
      catalog,
    );
    expect(opts.map((o) => o.value)).toEqual([
      'Injection Molding',
      'As Molded // Rib',
      'HoleSideCore // SimpleHole',
      'Slides // Undercut',
    ]);
    expect(opts.filter((o) => o.notOnPart).map((o) => o.lineProcess)).toEqual([
      'Injection Molding',
      'Injection Molding',
      'Injection Molding',
    ]);
  });

  it('does not mark an operation the part needs as not on the part', () => {
    const line = {
      ...injection,
      catalogOperations: [
        { operations: ['As Molded'], featureType: 'Rib', count: 4, status: 'ok' },
      ],
    };
    const opts = liveOperationOptions(
      [line],
      new Set(['injection_molding']),
      new Map(),
      catalog,
    );
    expect(opts.find((o) => o.value === 'As Molded // Rib')).toMatchObject({
      label: 'As Molded // Rib [4]',
    });
    expect(opts.find((o) => o.value === 'As Molded // Rib')!.notOnPart).toBeUndefined();
  });

  it('offers no catalog operation for a new line when the part has no live line of the category to attach it to', () => {
    expect(
      liveOperationOptions([], new Set(['injection_molding']), new Map(), catalog),
    ).toEqual([]);
  });

  it("lists the whole catalog for a saved line even when the page passed no live lines: the catalog does not depend on the part's live cost", () => {
    const opts = liveOperationOptions(
      [],
      new Set(['injection_molding']),
      new Map(),
      catalog,
      'Injection Molding',
    );
    expect(opts.map((o) => o.value)).toEqual([
      'As Molded // Rib',
      'HoleSideCore // SimpleHole',
      'Slides // Undercut',
    ]);
    expect(opts.every((o) => o.notOnPart && o.lineProcess === 'Injection Molding')).toBe(
      true,
    );
  });

  it('a live line of the category still wins over the saved line as the one the operations share', () => {
    const opts = liveOperationOptions(
      [injection],
      new Set(['injection_molding']),
      new Map(),
      catalog,
      'Something Else',
    );
    expect(opts.find((o) => o.value === 'Slides // Undercut')!.lineProcess).toBe(
      'Injection Molding',
    );
  });
});

describe("operationChoices: the Operation list in every state of the part's cost", () => {
  const classes = new Set(['injection_molding']);
  const catalog = [
    { operationCategory: 'As Molded', featureType: 'Rib' },
    { operationCategory: 'HoleSideCore', featureType: 'SimpleHole' },
    { operationCategory: 'Slides', featureType: 'Undercut' },
  ];
  const wholeCatalog = [
    'As Molded // Rib',
    'HoleSideCore // SimpleHole',
    'Slides // Undercut',
  ];
  const live = [
    {
      process: 'Injection Molding',
      machineClass: 'injection_molding',
      cycleTimeMin: 0.16,
      catalogOperations: [
        { operations: ['As Molded'], featureType: 'Rib', count: 4, status: 'ok' },
      ],
    },
  ];
  const choose = (over: Partial<Parameters<typeof operationChoices>[0]>) =>
    operationChoices({
      lines: live,
      machineClasses: classes,
      featureTypeByOperation: new Map(),
      catalogOperations: catalog,
      savedOperation: '',
      savedApplies: false,
      categoryOperation: 'Injection Molding',
      ...over,
    });
  const values = (o: ReturnType<typeof choose>) => o.map((x) => x.value);

  describe.each([
    ['loading (no cost lines yet)', undefined],
    ['loaded and empty', []],
    ['populated', live],
  ] as const)('%s', (_state, lines) => {
    it('a NEW line is offered the whole catalog of the category', () => {
      expect(wholeCatalog.every((v) => values(choose({ lines })).includes(v))).toBe(true);
    });

    it('a SAVED line is offered the whole catalog and keeps its saved operation visible and selectable', () => {
      const opts = choose({
        lines,
        savedOperation: 'Injection Molding',
        savedApplies: true,
      });
      expect(wholeCatalog.every((v) => values(opts).includes(v))).toBe(true);
      expect(opts.find((o) => o.value === 'Injection Molding')).toBeDefined();
    });

    it('lists nothing twice', () => {
      const v = values(
        choose({ lines, savedOperation: 'Injection Molding', savedApplies: true }),
      );
      expect(new Set(v).size).toBe(v.length);
    });

    it("every catalog operation is attached to a line of the part (the live one, else the saved one, else the category's own operation)", () => {
      const attached = choose({ lines }).filter(
        (o) => o.notOnPart || wholeCatalog.includes(o.value),
      );
      expect(attached.every((o) => o.lineProcess === 'Injection Molding')).toBe(true);
    });
  });

  it('the operations this part needs come first, with their counts, only when its cost is live', () => {
    expect(values(choose({ lines: live }))[0]).toBe('As Molded // Rib');
    expect(choose({ lines: live })[0]!.label).toBe('As Molded // Rib [4]');
    expect(choose({ lines: [] }).every((o) => o.notOnPart)).toBe(true);
  });

  it('a saved operation that no longer applies (the machine class changed) is not offered as saved', () => {
    expect(
      values(choose({ lines: [], savedOperation: 'Old Line', savedApplies: false })),
    ).not.toContain('Old Line');
  });

  it('a category with no catalog operations and no live line offers nothing, as before (the list is not forced)', () => {
    expect(choose({ lines: [], catalogOperations: [] })).toEqual([]);
  });
});

describe('findDuplicateOperation: one operation is one line', () => {
  const existing = [
    {
      id: 'a',
      opNbr: 10,
      machineClass: 'injection_molding',
      operation: 'Injection Molding',
    },
    { id: 'b', opNbr: 20, machineClass: 'deburring', operation: 'Deburring' },
  ];

  it('a new line with the operation of an existing line of the same machine class is a duplicate, and says which', () => {
    expect(
      findDuplicateOperation(existing, {
        machineClass: 'injection_molding',
        operation: ' injection molding ',
      }),
    ).toEqual({ opNbr: 10 });
  });

  it('another operation, or the same operation on another machine class, is not', () => {
    expect(
      findDuplicateOperation(existing, {
        machineClass: 'injection_molding',
        operation: 'HoleSideCore // SimpleHole',
      }),
    ).toBeNull();
    expect(
      findDuplicateOperation(existing, {
        machineClass: 'structural_foam_molding',
        operation: 'Injection Molding',
      }),
    ).toBeNull();
  });

  it('the line being edited is not its own duplicate', () => {
    expect(
      findDuplicateOperation(existing, {
        id: 'a',
        machineClass: 'injection_molding',
        operation: 'Injection Molding',
      }),
    ).toBeNull();
  });

  it('a line with no machine class or no operation cannot be judged', () => {
    expect(
      findDuplicateOperation(existing, {
        machineClass: '',
        operation: 'Injection Molding',
      }),
    ).toBeNull();
  });
});
