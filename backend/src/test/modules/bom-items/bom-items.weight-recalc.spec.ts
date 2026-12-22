import { weightRecalcNeeds } from '../../../modules/bom-items/bom-items.service';

describe('weightRecalcNeeds', () => {
  it('works the weight out again when a material grade is set, reading the volume from the part', () => {
    expect(weightRecalcNeeds({ materialGrade: ' Generic Aluminum, ANSI 6061 ' })).toEqual(
      { grade: 'Generic Aluminum, ANSI 6061', volumeMm3: undefined, family: null },
    );
  });

  it('works the weight out again when the volume changes, reading the grade from the part', () => {
    expect(
      weightRecalcNeeds({ volume: 58_898_012.49, familyClassification: 'milled' }),
    ).toEqual({ grade: '', volumeMm3: 58_898_012.49, family: 'milled' });
  });

  it('keeps a weight the update gives, and leaves the weight alone when neither the grade nor the volume changes', () => {
    expect(weightRecalcNeeds({ volume: 1000, weight: 2.5 })).toBeNull();
    expect(weightRecalcNeeds({ familyClassification: 'milled' })).toBeNull();
    expect(weightRecalcNeeds({ volume: 0 })).toBeNull();
  });
});
