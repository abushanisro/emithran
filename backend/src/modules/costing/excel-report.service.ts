import { Injectable, NotFoundException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { DatabaseService } from '../../common/database/database.service';
import {
  CostAggregationService,
  BomItemCostDto,
  ProcessLine,
  MaterialLine,
} from './cost-aggregation.service';
import {
  QuoteRatesService,
  type FactoryQuoteRates,
} from '../../common/quote-rates/quote-rates.service';
import { QUOTE_BASE_LABELS, QUOTE_LINES } from '../../common/quote-rates/ex-works-quote';

interface BomItemHeaderFields {
  part_number: string | null;
  name: string | null;
  description: string | null;
  material: string | null;
  material_grade: string | null;
  quantity: number | null;
  annual_volume: number | null;
  weight: number | null;
  volume: number | null;
  surface_area: number | null;
  sheet_thickness_mm: number | null;
  cut_length_mm: number | null;
  bend_count: number | null;
  hole_count: number | null;
  pierce_count: number | null;
  flat_pattern_area_mm2: number | null;
  max_length: number | null;
  max_width: number | null;
  max_height: number | null;
  make_buy: string | null;
  family_classification: string | null;
  thumbnail_url: string | null;
}

interface Money {
  code: string;
  symbol: string;
  fmt: string;
}
function moneyOf(code: string, symbol: string): Money {
  return { code, symbol, fmt: `"${symbol}"#,##0.00` };
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1A1A1A' },
};
const SECTION_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF3F4F6' },
};
const INPUT_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEFF6FF' },
};
const INPUT_FONT: Partial<ExcelJS.Font> = { color: { argb: 'FF1D4ED8' } };
const HEADER_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FFFFFFFF' } };
const TITLE_FONT: Partial<ExcelJS.Font> = { bold: true, size: 16 };
const SECTION_FONT: Partial<ExcelJS.Font> = { bold: true, size: 10 };
const LABEL_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FF4B5563' } };
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
  bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
  left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
  right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
};

@Injectable()
export class ExcelReportService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly costAggregation: CostAggregationService,
    private readonly quoteRates: QuoteRatesService,
  ) {}

  async generateBomItemReport(
    bomItemId: string,
    accessToken: string,
    locationParam?: string,
    organizationId?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const [cost, item] = await Promise.all([
      this.costAggregation.computeBomItemCost(bomItemId, accessToken),
      this.fetchItemHeaderFields(bomItemId, accessToken),
    ]);

    const location =
      locationParam ?? cost.processLines.find((l) => l.location)?.location ?? '';
    const wb = new ExcelJS.Workbook();
    wb.creator = 'EMITHRAN';
    wb.created = new Date();

    const money = moneyOf('USD', '$');
    const quote = location
      ? await this.quoteRates
          .forFactory(accessToken, organizationId ?? null, location)
          .catch(() => null)
      : null;
    this.buildReportSheet(wb, item, cost, money, quote);

    const arrayBuffer = await wb.xlsx.writeBuffer();
    const rawName = item.name ?? item.description ?? item.part_number ?? bomItemId;
    const safeName = rawName.replace(/[\\/:*?"<>|]/g, '-').trim();
    const filename = `${safeName}-Cost-Report.xlsx`;
    return { buffer: Buffer.from(arrayBuffer), filename };
  }

  private async fetchItemHeaderFields(
    bomItemId: string,
    accessToken?: string,
  ): Promise<BomItemHeaderFields> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .select(
        'part_number, name, description, material, material_grade, quantity, annual_volume, weight, ' +
          'volume, surface_area, sheet_thickness_mm, cut_length_mm, bend_count, hole_count, pierce_count, ' +
          'flat_pattern_area_mm2, max_length, max_width, max_height, make_buy, family_classification, thumbnail_url',
      )
      .eq('id', bomItemId)
      .single();

    if (error || !data) {
      throw new NotFoundException(`BOM item ${bomItemId} not found or not accessible.`);
    }
    return data as unknown as BomItemHeaderFields;
  }

  private parseThumbnail(
    dataUri: string | null,
  ): { base64: string; extension: 'jpeg' | 'png' } | null {
    if (!dataUri) return null;
    const match = dataUri.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/);
    if (!match) return null;
    const extension = match[1] === 'png' ? 'png' : 'jpeg';
    return { base64: dataUri, extension };
  }

  private buildReportSheet(
    wb: ExcelJS.Workbook,
    item: BomItemHeaderFields,
    cost: BomItemCostDto,
    money: Money,
    quote: FactoryQuoteRates | null,
  ) {
    const CURRENCY_FMT = money.fmt;
    const ws = wb.addWorksheet('Part Cost Report');
    const lines = cost.processLines.slice().sort((a, b) => a.opNbr - b.opNbr);
    const colCount = 3 + lines.length;
    ws.columns = [
      { width: 30 },
      { width: 18 },
      { width: 18 },
      ...lines.map(() => ({ width: 20 })),
    ];
    const colLetter = (n: number) => ws.getColumn(n).letter;

    const IMAGE_ROWS = 8;
    for (let i = 1; i <= IMAGE_ROWS; i++) ws.getRow(i).height = 20;

    const thumb = this.parseThumbnail(item.thumbnail_url);
    if (thumb) {
      const imageId = wb.addImage({ base64: thumb.base64, extension: thumb.extension });
      ws.addImage(imageId, {
        tl: { col: 0, row: 0 },
        ext: { width: 140, height: 140 },
        editAs: 'oneCell',
      });
    } else {
      ws.mergeCells(1, 1, IMAGE_ROWS, 2);
      const cell = ws.getCell(1, 1);
      cell.value = 'No 3D preview\ncaptured for this part';
      cell.font = { italic: true, size: 8, color: { argb: 'FF9CA3AF' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      };
    }

    let r = 1;
    ws.mergeCells(r, 3, r, 4);
    ws.getCell(r, 3).value = 'Part Cost Report';
    ws.getCell(r, 3).font = TITLE_FONT;
    r++;
    ws.mergeCells(r, 3, r, 4);
    ws.getCell(r, 3).value =
      `Generated ${new Date().toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })}  ·  ` +
      'blue cells are inputs — edit them and the cost recalculates  ·  ' +
      'built from the saved route';
    ws.getCell(r, 3).font = { italic: true, size: 8, color: { argb: 'FF9CA3AF' } };
    r++;

    const labelValue = (
      row: number,
      col: number,
      label: string,
      value: ExcelJS.CellValue,
    ) => {
      ws.getCell(row, col).value = label;
      ws.getCell(row, col).font = LABEL_FONT;
      ws.getCell(row, col + 1).value = value;
    };

    const partName = item.name ?? item.description ?? null;
    const digitalFactory = lines.find((l) => l.location)?.location ?? null;
    const batchSizeHeader = lines[0]?.batchSize ?? null;
    const materialUnitCost = cost.materialLines[0]?.unitCost ?? null;
    const processGroups =
      [...new Set(lines.map((l) => l.processGroup).filter(Boolean))].join(', ') || null;

    r++;
    labelValue(r, 3, 'Part Number', item.part_number ?? '—');
    labelValue(r, 5, 'Digital Factory', digitalFactory ?? '—');
    r++;
    labelValue(r, 3, 'Part Name', partName ?? '—');
    labelValue(r, 5, 'Batch Size', batchSizeHeader ?? '—');
    r++;
    labelValue(
      r,
      3,
      'Material',
      [item.material, item.material_grade].filter(Boolean).join(' / ') || '—',
    );
    labelValue(r, 5, 'Annual Volume', item.annual_volume ?? '—');
    r++;
    labelValue(r, 3, 'Process Group', processGroups ?? item.family_classification ?? '—');
    labelValue(r, 5, 'Quantity', item.quantity ?? '—');
    r++;
    labelValue(r, 3, 'Weight (kg)', item.weight ?? '—');
    labelValue(
      r,
      5,
      `Material Unit Cost (${money.symbol}/kg)`,
      materialUnitCost != null ? materialUnitCost : '—',
    );
    if (ws.getCell(r, 6).value != null) ws.getCell(r, 6).numFmt = CURRENCY_FMT;
    r++;
    labelValue(r, 3, 'Make / Buy', item.make_buy ?? '—');
    labelValue(r, 5, 'Currency', money.code);
    r = Math.max(r + 1, IMAGE_ROWS + 2);

    ws.getRow(r).height = 8;
    r += 2;

    const envelope = [item.max_length, item.max_width, item.max_height].every(
      (v) => v != null,
    )
      ? `${item.max_length} × ${item.max_width} × ${item.max_height}`
      : null;
    const drivers: [string, ExcelJS.CellValue][] = (
      [
        ['Sheet Thickness (mm)', item.sheet_thickness_mm],
        ['Cut Length (mm)', item.cut_length_mm],
        ['Bend Count', item.bend_count],
        ['Hole Count', item.hole_count],
        ['Pierce Count', item.pierce_count],
        ['Flat Pattern Area (mm²)', item.flat_pattern_area_mm2],
        ['Volume (mm³)', item.volume],
        ['Surface Area (mm²)', item.surface_area],
        ['Envelope L × W × H (mm)', envelope],
      ] as [string, ExcelJS.CellValue][]
    ).filter(([, v]) => v != null && v !== 0 && v !== '');
    if (drivers.length > 0) {
      ws.mergeCells(r, 1, r, colCount);
      ws.getCell(r, 1).value = 'Part Geometry (cost drivers)';
      ws.getCell(r, 1).font = SECTION_FONT;
      ws.getCell(r, 1).fill = SECTION_FILL;
      for (let c = 2; c <= colCount; c++) ws.getCell(r, c).fill = SECTION_FILL;
      r++;
      for (let k = 0; k < drivers.length; k += 2) {
        labelValue(r, 1, drivers[k][0], drivers[k][1]);
        if (drivers[k + 1]) labelValue(r, 3, drivers[k + 1][0], drivers[k + 1][1]);
        r++;
      }
      r++;
    }

    const route = lines
      .map((l) => l.machineName ?? l.operation ?? l.processGroup ?? '?')
      .filter((m, i, all) => i === 0 || m !== all[i - 1])
      .join('  >  ');
    ws.getCell(r, 1).value = 'Machine Route';
    ws.getCell(r, 1).font = LABEL_FONT;
    ws.mergeCells(r, 2, r, colCount);
    ws.getCell(r, 2).value = route || '—';
    ws.getCell(r, 2).alignment = { wrapText: true };
    r += 2;

    let matTotalRange: string | null = null;
    if (cost.materialLines.length > 0) {
      ws.mergeCells(r, 1, r, colCount);
      ws.getCell(r, 1).value = 'Material Lines (editable — 8-step formula)';
      ws.getCell(r, 1).font = SECTION_FONT;
      ws.getCell(r, 1).fill = SECTION_FILL;
      for (let c = 2; c <= colCount; c++) ws.getCell(r, c).fill = SECTION_FILL;
      r++;
      const u = money.symbol;
      const matHeaders = [
        'Material',
        `Unit Cost (${u}/kg)`,
        'Gross Usage (kg)',
        'Net Usage (kg)',
        'Scrap %',
        `Reclaim Rate (${u}/kg)`,
        'Overhead %',
        `Gross Mat. Cost (${u})`,
        `Reclaim Value (${u})`,
        `Net Mat. Cost (${u})`,
        `Scrap Adj. (${u})`,
        `Overhead Cost (${u})`,
        `Total Cost (${u})`,
      ];
      matHeaders.forEach((h, i) => {
        const cell = ws.getCell(r, i + 1);
        cell.value = h;
        cell.font = HEADER_FONT;
        cell.fill = HEADER_FILL;
      });
      r++;
      const matFirstRow = r;
      cost.materialLines.forEach((m: MaterialLine, i: number) => {
        const label = m.materialDescription
          ? `${m.materialName} (${m.materialDescription})`
          : m.materialName;
        ws.getCell(r, 1).value = label;

        const inputCell = (col: number, value: number, fmt: string) => {
          const cell = ws.getCell(r, col);
          cell.value = value;
          cell.numFmt = fmt;
          cell.fill = INPUT_FILL;
          cell.font = INPUT_FONT;
        };
        inputCell(2, m.unitCost, CURRENCY_FMT);
        inputCell(3, m.grossUsage, '#,##0.0000');
        inputCell(4, m.netUsage, '#,##0.0000');
        inputCell(5, m.scrap, '0.00"%"');
        inputCell(6, m.reclaimRate, CURRENCY_FMT);
        inputCell(7, m.overhead, '0.00"%"');

        const B = colLetter(2),
          C = colLetter(3),
          D = colLetter(4),
          E = colLetter(5),
          F = colLetter(6),
          G = colLetter(7);
        const H = colLetter(8),
          I = colLetter(9),
          J = colLetter(10),
          K = colLetter(11),
          L = colLetter(12);
        const formulaCell = (col: number, formula: string, fmt: string) => {
          const cell = ws.getCell(r, col);
          cell.value = { formula } as ExcelJS.CellFormulaValue;
          cell.numFmt = fmt;
        };
        formulaCell(8, `${C}${r}*${B}${r}`, CURRENCY_FMT);
        formulaCell(9, `(${C}${r}-${D}${r})*${F}${r}`, CURRENCY_FMT);
        formulaCell(10, `${H}${r}-${I}${r}`, CURRENCY_FMT);
        formulaCell(11, `${J}${r}*(${E}${r}/100)`, CURRENCY_FMT);
        formulaCell(12, `(${J}${r}+${K}${r})*(${G}${r}/100)`, CURRENCY_FMT);
        formulaCell(13, `${J}${r}+${K}${r}+${L}${r}`, CURRENCY_FMT);
        ws.getCell(r, 13).font = { bold: true };

        if (i % 2 === 1) {
          for (let c = 1; c <= 13; c++)
            if (!ws.getCell(r, c).fill) ws.getCell(r, c).fill = SECTION_FILL;
        }
        r++;
      });
      const matLastRow = r - 1;
      matTotalRange = `M${matFirstRow}:M${matLastRow}`;
      r++;
    }

    ws.mergeCells(r, 1, r, colCount);
    ws.getCell(r, 1).value = 'Cost Summary by Process (editable — change any blue cell)';
    ws.getCell(r, 1).font = SECTION_FONT;
    ws.getCell(r, 1).fill = SECTION_FILL;
    for (let c = 2; c <= colCount; c++) ws.getCell(r, c).fill = SECTION_FILL;
    r++;

    const processRow = r;
    ws.getCell(processRow, 1).value = 'Process';
    ws.getCell(processRow, 1).font = HEADER_FONT;
    ws.getCell(processRow, 1).fill = HEADER_FILL;
    ws.getCell(processRow, 2).fill = HEADER_FILL;
    ws.getCell(processRow, 3).fill = HEADER_FILL;
    lines.forEach((l, i) => {
      const cell = ws.getCell(processRow, 4 + i);
      cell.value = l.operation ?? l.processGroup ?? `Op ${l.opNbr}`;
      cell.font = HEADER_FONT;
      cell.fill = HEADER_FILL;
    });
    r++;

    const headerRow = r;
    const headers = [
      'Cost Element',
      'Part Total',
      'Material Stock',
      ...lines.map((l) => l.machineName ?? l.operation ?? `Op ${l.opNbr}`),
    ];
    headers.forEach((h, i) => {
      const cell = ws.getCell(headerRow, i + 1);
      cell.value = h;
      cell.font = HEADER_FONT;
      cell.fill = HEADER_FILL;
    });
    r++;
    const opRow = r;
    ws.getCell(opRow, 1).value = 'Op # / Labour Type';
    ws.getCell(opRow, 1).font = { italic: true, size: 8, color: { argb: 'FF9CA3AF' } };
    lines.forEach((l, i) => {
      const cell = ws.getCell(opRow, 4 + i);
      cell.value = `${l.opNbr}${l.laborType ? ' · ' + l.laborType : ''}`;
      cell.font = { italic: true, size: 8, color: { argb: 'FF9CA3AF' } };
    });
    r++;

    const subHeader = (label: string) => {
      ws.getCell(r, 1).value = label;
      ws.getCell(r, 1).font = { bold: true, size: 9 };
      r++;
    };

    const rows: Record<string, number> = {};

    const inputRow = (
      key: string,
      label: string,
      value: (l: ProcessLine) => number,
      fmt: string,
      sumTotal = true,
    ) => {
      rows[key] = r;
      ws.getCell(r, 1).value = label;
      if (sumTotal) {
        ws.getCell(r, 2).value = {
          formula: `SUM(${colLetter(4)}${r}:${colLetter(colCount)}${r})`,
        } as ExcelJS.CellFormulaValue;
        ws.getCell(r, 2).numFmt = fmt;
      }
      lines.forEach((l, i) => {
        const cell = ws.getCell(r, 4 + i);
        cell.value = value(l);
        cell.numFmt = fmt;
        cell.fill = INPUT_FILL;
        cell.font = INPUT_FONT;
      });
      for (let c = 1; c <= colCount; c++) ws.getCell(r, c).border = THIN_BORDER;
      r++;
    };

    const formulaRow = (
      key: string,
      label: string,
      perCol: (colL: string) => string,
      fmt: string,
      opts: { bold?: boolean; sumTotal?: boolean } = {},
    ) => {
      rows[key] = r;
      ws.getCell(r, 1).value = label;
      if (opts.sumTotal !== false) {
        ws.getCell(r, 2).value = {
          formula: `SUM(${colLetter(4)}${r}:${colLetter(colCount)}${r})`,
        } as ExcelJS.CellFormulaValue;
        ws.getCell(r, 2).numFmt = fmt;
      }
      lines.forEach((_l, i) => {
        const cl = colLetter(4 + i);
        const cell = ws.getCell(r, 4 + i);
        cell.value = { formula: perCol(cl) } as ExcelJS.CellFormulaValue;
        cell.numFmt = fmt;
      });
      for (let c = 1; c <= colCount; c++) {
        ws.getCell(r, c).border = THIN_BORDER;
        if (opts.bold) ws.getCell(r, c).font = { bold: true };
      }
      r++;
    };

    subHeader('Manufacturing Times & Batch');
    inputRow(
      'cycleTimeHr',
      'Cycle Time (hr)',
      (l) => l.cycleTimeSec / 3600,
      '#,##0.0000',
    );
    inputRow('setupTimeHr', 'Setup Time (hr)', (l) => l.setupTimeMin / 60, '#,##0.0000');
    inputRow('batchSize', 'Batch Size', (l) => l.batchSize, '#,##0', false);
    inputRow('partsPerCycle', 'Parts / Cycle', (l) => l.partsPerCycle, '#,##0', false);
    inputRow('heads', 'Heads (run)', (l) => l.heads, '#,##0', false);
    inputRow('setupManning', 'Setup Manning', (l) => l.setupManning, '#,##0', false);
    inputRow('scrapPct', 'Scrap %', (l) => l.scrap, '0.00"%"', false);
    r++;

    subHeader(`Manufacturing Rates (${money.code} / hr)`);
    inputRow(
      'machineRate',
      `Machine Rate (${money.symbol}/hr)`,
      (l) => l.machineRate,
      CURRENCY_FMT,
      false,
    );
    inputRow(
      'laborRate',
      `Labour Rate (${money.symbol}/hr)`,
      (l) => l.laborRate,
      CURRENCY_FMT,
      false,
    );
    inputRow(
      'otherCost',
      'Other per part (energy, consumables)',
      (l) => l.otherCostPerPart ?? 0,
      CURRENCY_FMT,
    );
    r++;

    subHeader(`Cost Summary (${money.code})`);
    if (matTotalRange) {
      rows.rawMaterialCost = r;
      ws.getCell(r, 1).value = 'Raw Material Cost';
      ws.getCell(r, 2).value = {
        formula: `SUM(${matTotalRange})`,
      } as ExcelJS.CellFormulaValue;
      ws.getCell(r, 2).numFmt = CURRENCY_FMT;
      ws.getCell(r, 3).value = {
        formula: `SUM(${matTotalRange})`,
      } as ExcelJS.CellFormulaValue;
      ws.getCell(r, 3).numFmt = CURRENCY_FMT;
      for (let c = 1; c <= colCount; c++) ws.getCell(r, c).border = THIN_BORDER;
      r++;
    }

    formulaRow(
      'laborCost',
      'Labour Cost',
      (c) =>
        `${c}${rows.cycleTimeHr}*${c}${rows.laborRate}*${c}${rows.heads}/${c}${rows.partsPerCycle}`,
      CURRENCY_FMT,
    );
    formulaRow(
      'machineCost',
      'Machine / Direct Cost',
      (c) => `${c}${rows.cycleTimeHr}*${c}${rows.machineRate}/${c}${rows.partsPerCycle}`,
      CURRENCY_FMT,
    );
    formulaRow(
      'setupCost',
      'Amortized Batch Setup',
      (c) =>
        `${c}${rows.setupTimeHr}*(${c}${rows.machineRate}+${c}${rows.laborRate}*${c}${rows.setupManning})/${c}${rows.batchSize}`,
      CURRENCY_FMT,
    );
    formulaRow(
      'scrapAdj',
      'Scrap / Yield Adjustment',
      (c) =>
        `(${c}${rows.laborCost}+${c}${rows.machineCost}+${c}${rows.setupCost})*(${c}${rows.scrapPct}/100)`,
      CURRENCY_FMT,
    );
    formulaRow(
      'totalProcessCost',
      'Total Process Cost / part',
      (c) =>
        `${c}${rows.laborCost}+${c}${rows.machineCost}+${c}${rows.setupCost}+${c}${rows.scrapAdj}+${c}${rows.otherCost}`,
      CURRENCY_FMT,
      { bold: true },
    );
    r++;

    const staticRow = (label: string, value: number, bold = false) => {
      ws.getCell(r, 1).value = label;
      ws.getCell(r, 2).value = value;
      ws.getCell(r, 2).numFmt = CURRENCY_FMT;
      for (let c = 1; c <= colCount; c++) {
        ws.getCell(r, c).border = THIN_BORDER;
        if (bold) ws.getCell(r, c).font = { bold: true };
      }
      r++;
    };
    staticRow('Tooling & Fixture Cost', cost.toolingCost);
    staticRow('Packaging & Logistics Cost', cost.packagingCost);
    staticRow('Procured Parts Cost', cost.procuredPartCost);

    const toolingAddr = `B${r - 3}`,
      packagingAddr = `B${r - 2}`,
      procuredAddr = `B${r - 1}`;
    const rawMaterialTerm =
      rows.rawMaterialCost != null ? `B${rows.rawMaterialCost}+` : '';

    rows.manufacturingCost = r;
    ws.getCell(r, 1).value = 'Fully Burdened Manufacturing Cost';
    ws.getCell(r, 2).value = {
      formula: `${rawMaterialTerm}B${rows.totalProcessCost}+${toolingAddr}+${packagingAddr}+${procuredAddr}`,
    } as ExcelJS.CellFormulaValue;
    ws.getCell(r, 2).numFmt = CURRENCY_FMT;
    for (let c = 1; c <= colCount; c++) {
      ws.getCell(r, c).border = THIN_BORDER;
      ws.getCell(r, c).font = { bold: true };
    }
    r++;

    if (quote) {
      const baseAddr: Record<string, string> = {
        material: rows.rawMaterialCost != null ? `B${rows.rawMaterialCost}` : '0',
        process: `B${rows.totalProcessCost}`,
        partCost: `B${rows.manufacturingCost}`,
      };
      ws.getCell(r, 1).value =
        `Ex-works quote — ${quote.location} rates (${quote.source === 'organization' ? "the organization's own" : 'default'}); blue rates are inputs`;
      ws.getCell(r, 1).font = LABEL_FONT;
      r++;
      const first = r;
      for (const line of QUOTE_LINES) {
        ws.getCell(r, 1).value = `${line.label} (% of ${QUOTE_BASE_LABELS[line.base]})`;
        ws.getCell(r, 3).value = quote.rates[line.rate];
        ws.getCell(r, 3).numFmt = '0.00"%"';
        ws.getCell(r, 3).fill = INPUT_FILL;
        ws.getCell(r, 3).font = INPUT_FONT;
        ws.getCell(r, 2).value = {
          formula: `${baseAddr[line.base]}*(C${r}/100)`,
        } as ExcelJS.CellFormulaValue;
        ws.getCell(r, 2).numFmt = CURRENCY_FMT;
        for (let c = 1; c <= 3; c++) ws.getCell(r, c).border = THIN_BORDER;
        r++;
      }
      ws.getCell(r, 1).value = 'Ex-Works Quote';
      ws.getCell(r, 2).value = {
        formula: `B${rows.manufacturingCost}+SUM(B${first}:B${r - 1})`,
      } as ExcelJS.CellFormulaValue;
      ws.getCell(r, 2).numFmt = CURRENCY_FMT;
      for (let c = 1; c <= colCount; c++) {
        ws.getCell(r, c).border = THIN_BORDER;
        ws.getCell(r, c).font = { bold: true };
      }
      r++;
    } else {
      ws.getCell(r, 1).value =
        `No ex-works rates on file for ${cost.processLines.find((l) => l.location)?.location ?? 'this factory'}: no quote is made.`;
      ws.getCell(r, 1).font = { italic: true, color: { argb: 'FF9CA3AF' } };
      r++;
    }

    ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 0 }];
  }
}
