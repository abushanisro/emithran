import { RESOURCE_LIMITS, type XlsxLimits } from '../resource-limits';
import type { ZipLimits } from './inspect-zip';

export const MAX_XLSX_UPLOAD_BYTES = 20 * 1024 * 1024;

export function xlsxZipLimits(limits: XlsxLimits = RESOURCE_LIMITS.xlsx): ZipLimits {
  return {
    maxEntries: limits.maxEntries,
    maxEntryBytes: limits.maxEntryBytes,
    maxTotalBytes: limits.maxExpandedBytes,
    maxRatio: limits.maxRatio,
    prefixLimits: [{ prefix: 'xl/media/', maxBytes: limits.maxMediaEntryBytes }],
  };
}
