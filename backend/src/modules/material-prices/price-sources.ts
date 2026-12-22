import type ExcelJS from 'exceljs';

export interface Observation {
  period: string;
  value: number;
}

export const PINK_SHEET_PAGE = 'https://www.worldbank.org/en/research/commodity-markets';
const PINK_SHEET_FILE =
  /https:\/\/thedocs\.worldbank\.org\/[^"'\s<>]*CMO-Historical-Data-Monthly\.xlsx/;
const PINK_SHEET_PRICES = 'Monthly Prices';
export const MONTHS_READ = 24;

export function pinkSheetFile(page: string): string | null {
  return PINK_SHEET_FILE.exec(page)?.[0] ?? null;
}

const cellText = (value: ExcelJS.CellValue): string =>
  typeof value === 'string' ? value.trim() : '';

export function readPinkSheet(
  workbook: ExcelJS.Workbook,
  series: readonly string[],
): Map<string, Observation[]> {
  const sheet = workbook.getWorksheet(PINK_SHEET_PRICES);
  if (!sheet) throw new Error(`the workbook has no "${PINK_SHEET_PRICES}" sheet`);

  const wanted = new Set(series);
  let headingRow = 0;
  const columnOf = new Map<string, number>();
  for (let r = 1; r <= Math.min(sheet.rowCount, 20) && !headingRow; r++) {
    sheet.getRow(r).eachCell((cell, column) => {
      const text = cellText(cell.value);
      if (wanted.has(text) && !columnOf.has(text)) columnOf.set(text, column);
    });
    if (columnOf.size) headingRow = r;
  }
  if (!headingRow)
    throw new Error(
      `the "${PINK_SHEET_PRICES}" sheet names none of: ${series.join(', ')}`,
    );

  const read = new Map<string, Observation[]>();
  for (
    let r = Math.max(headingRow + 1, sheet.rowCount - MONTHS_READ + 1);
    r <= sheet.rowCount;
    r++
  ) {
    const row = sheet.getRow(r);
    const month = /^(\d{4})M(\d{2})$/.exec(cellText(row.getCell(1).value));
    if (!month) continue;
    for (const [name, column] of columnOf) {
      const observations = read.get(name) ?? [];
      const value = row.getCell(column).value;
      if (typeof value === 'number')
        observations.push({ period: `${month[1]}-${month[2]}-01`, value });
      read.set(name, observations);
    }
  }
  return read;
}

export const BLS_API = 'https://api.bls.gov/publicAPI';

export function blsRequest(
  seriesIds: readonly string[],
  year: number,
  key?: string,
): { url: string; body: Record<string, unknown> } {
  const body = {
    seriesid: [...seriesIds],
    startyear: String(year - 1),
    endyear: String(year),
  };
  return key
    ? { url: `${BLS_API}/v2/timeseries/data/`, body: { ...body, registrationkey: key } }
    : { url: `${BLS_API}/v1/timeseries/data/`, body };
}

export function readBlsSeries(answer: unknown): Map<string, Observation[]> {
  const body = (answer !== null && typeof answer === 'object' ? answer : {}) as {
    status?: string;
    message?: string[];
    Results?: {
      series?: {
        seriesID?: string;
        data?: { year?: string; period?: string; value?: string }[];
      }[];
    };
  };
  const series = body.Results?.series;
  if (body.status !== 'REQUEST_SUCCEEDED' || !Array.isArray(series)) {
    throw new Error(
      `BLS refused the request: ${(body.message ?? []).join(' ') || (body.status ?? 'no status')}`.slice(
        0,
        300,
      ),
    );
  }
  const read = new Map<string, Observation[]>();
  for (const one of series) {
    if (!one.seriesID) continue;
    const observations: Observation[] = [];
    for (const point of one.data ?? []) {
      const month = /^M(0[1-9]|1[0-2])$/.exec(point.period ?? '');
      const value = Number(point.value);
      const year = /^\d{4}$/.exec(point.year ?? '')?.[0];
      if (month && year && Number.isFinite(value))
        observations.push({ period: `${year}-${month[1]}-01`, value });
    }
    read.set(
      one.seriesID,
      observations.sort((a, b) => a.period.localeCompare(b.period)),
    );
  }
  return read;
}

const LARGEST_MONTHLY_MOVE = 2;

export function whyNotStorable(
  read: readonly Observation[],
  lastStored: Observation | null,
  today: Date,
): string | null {
  if (!read.length) return 'the source has no value for it';
  const thisMonth = `${today.toISOString().slice(0, 7)}-01`;
  const ordered = [...read].sort((a, b) => a.period.localeCompare(b.period));
  for (const one of ordered) {
    if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(one.period))
      return `"${one.period}" is not a month`;
    if (one.period > thisMonth) return `${one.period} is in the future`;
    if (!Number.isFinite(one.value) || one.value <= 0)
      return `the value for ${one.period} is ${one.value}`;
  }
  const moves = (from: Observation, to: Observation) =>
    Math.max(to.value / from.value, from.value / to.value);
  for (let k = 1; k < ordered.length; k++) {
    if (moves(ordered[k - 1], ordered[k]) > LARGEST_MONTHLY_MOVE) {
      return `${ordered[k].period} is ${ordered[k].value} after ${ordered[k - 1].value}: more than ${LARGEST_MONTHLY_MOVE} times apart in a month`;
    }
  }
  if (!lastStored) return null;
  const again = ordered.find((one) => one.period === lastStored.period);
  if (again && moves(lastStored, again) > LARGEST_MONTHLY_MOVE) {
    return `${again.period} was stored as ${lastStored.value} and now reads ${again.value}`;
  }
  if (ordered[ordered.length - 1].period < lastStored.period)
    return `the newest value read (${ordered[ordered.length - 1].period}) is older than the one stored (${lastStored.period})`;
  return null;
}
