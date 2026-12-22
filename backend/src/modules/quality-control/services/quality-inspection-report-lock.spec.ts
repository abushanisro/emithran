import { ConflictException } from '@nestjs/common';

import { QualityInspectionService } from './quality-inspection.service';

function serviceWith(status: string) {
  const calls: string[] = [];
  const query: any = {
    select: () => query,
    eq: () => query,
    single: async () => ({ data: { organization_id: 'org-1', status }, error: null }),
    upsert: () => {
      calls.push('upsert');
      return query;
    },
    then: (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null }),
  };
  const database: any = { getUserClient: () => ({ from: () => query }) };
  return { service: new QualityInspectionService(database), calls };
}

const report: any = {
  balloonDrawing: {
    partName: 'p',
    material: 'm',
    drawingTitle: 't',
    drawingSize: 'A4',
    balloonAnnotations: [],
  },
  finalInspectionReport: {
    companyName: 'c',
    inspectionDate: '2026-01-01',
    rawMaterial: 'r',
    inspectionBy: 'i',
    status: 'pass',
  },
  inspectionTable: { samples: [], measurements: [] },
};

describe('detailed report of a decided inspection', () => {
  it.each(['approved', 'rejected'])(
    'is not saved when the inspection is %s',
    async (status) => {
      const { service, calls } = serviceWith(status);
      await expect(
        service.saveDetailedInspectionReport('i1', report, 'u1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(calls).toEqual([]);
    },
  );
});
