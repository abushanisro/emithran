import * as ExcelJS from 'exceljs';

export interface RowData {
  number: number;
  cellCount: number;
  values: ExcelJS.CellValue[];
}

export interface SheetData {
  name: string;
  state: ExcelJS.WorksheetState;
  rows: RowData[];
}

export function workbookToData(workbook: ExcelJS.Workbook): SheetData[] {
  return workbook.worksheets.map((sheet) => {
    const rows: RowData[] = [];
    for (let number = 1; number <= sheet.rowCount; number++) {
      const row = sheet.findRow(number);
      if (row)
        rows.push({
          number,
          cellCount: row.cellCount,
          values: row.values as ExcelJS.CellValue[],
        });
    }
    return { name: sheet.name, state: sheet.state, rows };
  });
}

export function workbookFromData(sheets: SheetData[]): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  for (const data of sheets) {
    const sheet = workbook.addWorksheet(data.name, { state: data.state });
    for (const { number, cellCount, values } of data.rows) {
      const row = sheet.getRow(number);
      values.forEach((value, column) => {
        if (value !== undefined && value !== null) row.getCell(column).value = value;
      });
      if (cellCount > 0) row.getCell(cellCount);
    }
  }
  return workbook;
}
