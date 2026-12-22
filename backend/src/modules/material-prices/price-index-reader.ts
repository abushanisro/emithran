import { Injectable } from '@nestjs/common';
import axios from 'axios';

import {
  blsRequest,
  PINK_SHEET_PAGE,
  pinkSheetFile,
  readBlsSeries,
  readPinkSheet,
  type Observation,
} from './price-sources';
import { readWorkbookInWorker } from '../../common/heavy-work/heavy-work';

export type PriceSource = 'world_bank_pink_sheet' | 'bls_ppi';

const TIMEOUT_MS = 60_000;
const LARGEST_WORKBOOK_BYTES = 20 * 1024 * 1024;
const LARGEST_PAGE_BYTES = 5 * 1024 * 1024;
const HEADERS = { 'User-Agent': 'material-price-index-reader', Accept: '*/*' };

@Injectable()
export class PriceIndexReader {
  async read(
    source: PriceSource,
    series: readonly string[],
  ): Promise<Map<string, Observation[]>> {
    return source === 'world_bank_pink_sheet' ? this.pinkSheet(series) : this.bls(series);
  }

  private async pinkSheet(
    series: readonly string[],
  ): Promise<Map<string, Observation[]>> {
    const page = await axios.get<string>(PINK_SHEET_PAGE, {
      timeout: TIMEOUT_MS,
      responseType: 'text',
      maxContentLength: LARGEST_PAGE_BYTES,
      headers: HEADERS,
    });
    const file = pinkSheetFile(page.data);
    if (!file)
      throw new Error(
        'the World Bank commodity page no longer links the monthly price workbook',
      );
    const workbook = await axios.get<ArrayBuffer>(file, {
      timeout: TIMEOUT_MS,
      responseType: 'arraybuffer',
      maxContentLength: LARGEST_WORKBOOK_BYTES,
      maxRedirects: 3,
      headers: HEADERS,
    });
    return readPinkSheet(await readWorkbookInWorker(Buffer.from(workbook.data)), series);
  }

  private async bls(series: readonly string[]): Promise<Map<string, Observation[]>> {
    const { url, body } = blsRequest(
      series,
      new Date().getUTCFullYear(),
      process.env.BLS_API_KEY?.trim() ? process.env.BLS_API_KEY.trim() : undefined,
    );
    const answer = await axios.post<unknown>(url, body, {
      timeout: TIMEOUT_MS,
      maxContentLength: LARGEST_PAGE_BYTES,
      maxRedirects: 0,
      headers: { ...HEADERS, 'Content-Type': 'application/json' },
    });
    return readBlsSeries(answer.data);
  }
}
