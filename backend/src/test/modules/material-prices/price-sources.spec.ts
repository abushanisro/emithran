import ExcelJS from 'exceljs';

import {
  blsRequest,
  pinkSheetFile,
  readBlsSeries,
  readPinkSheet,
  whyNotStorable,
  type Observation,
} from '../../../modules/material-prices/price-sources';

function pinkSheet(
  months: [string, ...(number | string)[]][],
  headings = ['Crude oil, average', 'Aluminum', 'Copper'],
): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Monthly Prices');
  sheet.getRow(1).getCell(1).value = 'World Bank Commodity Price Data (The Pink Sheet)';
  headings.forEach((heading, k) => {
    sheet.getRow(5).getCell(2 + k).value = heading;
  });
  ['($/bbl)', '($/mt)', '($/mt)'].forEach((unit, k) => {
    sheet.getRow(6).getCell(2 + k).value = unit;
  });
  months.forEach((month, k) => {
    month.forEach((value, column) => {
      sheet.getRow(7 + k).getCell(1 + column).value = value;
    });
  });
  return workbook;
}

describe('the Pink Sheet', () => {
  it('finds the monthly workbook the commodity page links, whatever its release folder', () => {
    const page =
      '<a href="https://thedocs.worldbank.org/en/doc/abc123-0050012026/related/CMO-Historical-Data-Monthly.xlsx">Monthly prices</a>';
    expect(pinkSheetFile(page)).toBe(
      'https://thedocs.worldbank.org/en/doc/abc123-0050012026/related/CMO-Historical-Data-Monthly.xlsx',
    );
    expect(
      pinkSheetFile(
        '<a href="https://example.com/CMO-Historical-Data-Monthly.xlsx">x</a>',
      ),
    ).toBeNull();
    expect(pinkSheetFile('<p>moved</p>')).toBeNull();
  });

  it('reads each named series by its heading, a month a row', () => {
    const file = pinkSheet([
      ['2026M10', 108.5, 3061, 14508],
      ['2026M11', 90.8, 3093, 13109],
    ]);
    const read = readPinkSheet(file, ['Aluminum', 'Copper']);
    expect(read.get('Aluminum')).toEqual([
      { period: '2026-10-01', value: 3061 },
      { period: '2026-11-01', value: 3093 },
    ]);
    expect(read.get('Copper')).toEqual([
      { period: '2026-10-01', value: 14508 },
      { period: '2026-11-01', value: 13109 },
    ]);
    expect(read.has('Crude oil, average')).toBe(false);
  });

  it('skips a month the source has no value for, and leaves out a series the sheet does not have', () => {
    const file = pinkSheet([
      ['2026M10', 108.5, '…', 14508],
      ['2026M11', 90.8, 3093, 13109],
    ]);
    const read = readPinkSheet(file, ['Aluminum', 'Nickel']);
    expect(read.get('Aluminum')).toEqual([{ period: '2026-11-01', value: 3093 }]);
    expect(read.has('Nickel')).toBe(false);
  });

  it('says so when the sheet or every heading is gone', () => {
    const other = new ExcelJS.Workbook();
    other.addWorksheet('Something else');
    expect(() => readPinkSheet(other, ['Aluminum'])).toThrow('no "Monthly Prices" sheet');
    expect(() => readPinkSheet(pinkSheet([['2026M11', 1, 2, 3]]), ['Nickel'])).toThrow(
      'names none of: Nickel',
    );
  });
});

describe('the BLS producer price indices', () => {
  it('asks for last year and this one, with the key only when there is one', () => {
    expect(blsRequest(['WPU1017'], 2026)).toEqual({
      url: 'https://api.bls.gov/publicAPI/v1/timeseries/data/',
      body: { seriesid: ['WPU1017'], startyear: '2025', endyear: '2026' },
    });
    expect(blsRequest(['WPU1017'], 2026, 'k').url).toBe(
      'https://api.bls.gov/publicAPI/v2/timeseries/data/',
    );
    expect(blsRequest(['WPU1017'], 2026, 'k').body).toMatchObject({
      registrationkey: 'k',
    });
  });

  it('reads the monthly values oldest first and leaves the annual average out', () => {
    const read = readBlsSeries({
      status: 'REQUEST_SUCCEEDED',
      Results: {
        series: [
          {
            seriesID: 'WPU1017',
            data: [
              { year: '2026', period: 'M10', value: '399.645' },
              { year: '2026', period: 'M09', value: '389.050' },
              { year: '2025', period: 'M13', value: '350.1' },
            ],
          },
        ],
      },
    });
    expect(read.get('WPU1017')).toEqual([
      { period: '2026-09-01', value: 389.05 },
      { period: '2026-10-01', value: 399.645 },
    ]);
  });

  it('throws what the API said when it refused', () => {
    expect(() =>
      readBlsSeries({
        status: 'REQUEST_NOT_PROCESSED',
        message: ['daily threshold reached'],
        Results: {},
      }),
    ).toThrow('daily threshold reached');
    expect(() => readBlsSeries('<html>')).toThrow('BLS refused the request');
  });
});

describe('what may be stored', () => {
  const today = new Date('2026-12-08T00:00:00Z');
  const month = (period: string, value: number): Observation => ({ period, value });

  it('takes an ordinary series, with or without one stored before', () => {
    const read = [month('2026-10-01', 3061), month('2026-11-01', 3093)];
    expect(whyNotStorable(read, null, today)).toBeNull();
    expect(whyNotStorable(read, month('2026-11-01', 3090), today)).toBeNull();
    expect(whyNotStorable(read, month('2026-10-01', 3061), today)).toBeNull();
  });

  it('refuses nothing, a value that is not a price and a month that has not happened', () => {
    expect(whyNotStorable([], null, today)).toBe('the source has no value for it');
    expect(whyNotStorable([month('2026-11-01', 0)], null, today)).toContain('is 0');
    expect(whyNotStorable([month('2027-01-01', 3000)], null, today)).toContain(
      'in the future',
    );
    expect(whyNotStorable([month('2026-11-15', 3000)], null, today)).toContain(
      'not a month',
    );
  });

  it('refuses a series that jumps more than a price moves in a month: the wrong column was read', () => {
    expect(
      whyNotStorable(
        [month('2026-10-01', 3061), month('2026-11-01', 13109)],
        null,
        today,
      ),
    ).toContain('more than 2 times apart');
    expect(
      whyNotStorable([month('2026-11-01', 13109)], month('2026-11-01', 3093), today),
    ).toContain('was stored as 3093 and now reads 13109');
  });

  it('refuses a source that went back in time', () => {
    expect(
      whyNotStorable([month('2026-08-01', 3000)], month('2026-11-01', 3093), today),
    ).toContain('older than the one stored');
  });
});
