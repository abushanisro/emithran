import * as ExcelJS from 'exceljs';

import { ExcelReportService } from '../../../modules/costing/excel-report.service';

const cost = {
  processLines: [
    {
      opNbr: 10,
      operation: 'Turning',
      location: 'India',
      batchSize: 25,
      machineRate: 20,
      laborRate: 5,
      cycleTimeSec: 60,
      setupTimeMin: 30,
      heads: 1,
      setupManning: 1,
      partsPerCycle: 1,
      scrap: 0,
      totalCostPerPart: 1,
    },
  ],
  materialLines: [],
  rawMaterialCost: 0,
  processCost: 1,
  toolingCost: 0,
  packagingCost: 0,
  procuredPartCost: 0,
  manufacturingCost: 1,
  sgaCost: 0,
  profitCost: 0,
  sellingPrice: 1,
};

describe('ExcelReportService', () => {
  it('writes the saved route into a workbook that opens', async () => {
    const single = { data: { name: 'Shaft/A', thumbnail_url: null }, error: null };
    const query = {
      select: () => query,
      eq: () => query,
      single: () => Promise.resolve(single),
    };
    const service = new ExcelReportService(
      { getUserClient: () => ({ from: () => query }) } as never,
      { computeBomItemCost: () => Promise.resolve(cost) } as never,
      { forFactory: () => Promise.resolve(null) } as never,
    );
    const { buffer, filename } = await service.generateBomItemReport('i', 't');
    expect(filename).toBe('Shaft-A-Cost-Report.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Part Cost Report']);
    expect(JSON.stringify(wb.worksheets[0].getSheetValues())).toContain('Turning');
  });
});
