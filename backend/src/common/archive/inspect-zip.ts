import { inflateRawSync } from 'zlib';

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxRatio?: number;
  prefixLimits?: readonly { prefix: string; maxBytes: number }[];
  readSuffixes?: readonly string[];
  oversized?: 'refuse' | 'leave';
}

export interface ZipEntryInfo {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  size: number;
  dataStart: number;
  unread?: 'kind' | 'size';
}

export type ZipRejection =
  | 'archive_unreadable'
  | 'archive_zip64'
  | 'archive_too_many_entries'
  | 'archive_entry_too_large'
  | 'archive_too_large'
  | 'archive_ratio'
  | 'archive_overlap'
  | 'archive_encrypted'
  | 'archive_unsafe_path'
  | 'archive_unsupported_method'
  | 'archive_size_mismatch';

export type ZipInspection =
  | { ok: true; entries: ZipEntryInfo[] }
  | { ok: false; code: ZipRejection; message: string };

const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const EOCD = 0x06054b50;
const RATIO_FLOOR_BYTES = 1024 * 1024;
const STORED = 0;
const DEFLATE = 8;

const megabytes = (bytes: number) => Math.floor(bytes / (1024 * 1024));

function safePath(name: string): boolean {
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return false;
  const segments = (name.endsWith('/') ? name.slice(0, -1) : name).split('/');
  return segments.every((s) => s !== '' && s !== '.' && s !== '..');
}

export function inspectZip(buf: Buffer, limits: ZipLimits): ZipInspection {
  const reject = (code: ZipRejection, message: string): ZipInspection => ({
    ok: false,
    code,
    message,
  });
  const unreadable = (message: string) => reject('archive_unreadable', message);

  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return unreadable('Archive has no central directory.');
  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff)
    return reject('archive_zip64', 'ZIP64 archives are not accepted.');
  if (count > limits.maxEntries)
    return reject(
      'archive_too_many_entries',
      `Archive holds more than ${limits.maxEntries} entries.`,
    );
  const dirEnd = dirOffset + dirSize;
  if (dirEnd > eocd) return unreadable('Archive central directory is truncated.');

  const entries: ZipEntryInfo[] = [];
  const ranges: { start: number; end: number }[] = [];
  let total = 0;
  let compressedTotal = 0;
  let readCompressed = 0;
  let cursor = dirOffset;
  for (let n = 0; n < count; n++) {
    if (cursor + 46 > dirEnd || buf.readUInt32LE(cursor) !== CENTRAL)
      return unreadable('Archive central directory is corrupt.');
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const size = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const recordEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > dirEnd) return unreadable('Archive central directory is corrupt.');
    const name = buf
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString(flags & 0x800 ? 'utf8' : 'latin1')
      .split('\\')
      .join('/');
    cursor = recordEnd;

    if (
      size === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      return reject('archive_zip64', 'ZIP64 archives are not accepted.');
    }
    if (!safePath(name))
      return reject('archive_unsafe_path', 'Archive contains an unsafe file path.');
    const lower = name.toLowerCase();
    let unread: ZipEntryInfo['unread'] =
      limits.readSuffixes === undefined ||
      name.endsWith('/') ||
      limits.readSuffixes.some((suffix) => lower.endsWith(suffix))
        ? undefined
        : 'kind';
    if (unread === undefined) {
      if (flags & 0x1)
        return reject(
          'archive_encrypted',
          `${name} is encrypted; upload an unencrypted archive.`,
        );
      if (method !== STORED && method !== DEFLATE) {
        return reject(
          'archive_unsupported_method',
          `${name}: compression method ${method} is not supported (stored and deflate are).`,
        );
      }
      const prefixLimit =
        limits.prefixLimits?.find((p) => name.startsWith(p.prefix))?.maxBytes ?? Infinity;
      const entryLimit = Math.min(prefixLimit, limits.maxEntryBytes);
      if (size > entryLimit) {
        if (limits.oversized !== 'leave')
          return reject(
            'archive_entry_too_large',
            `${name} expands to more than ${megabytes(entryLimit)} MB.`,
          );
        unread = 'size';
      }
    }
    if (unread === undefined) {
      total += size;
      if (total > limits.maxTotalBytes)
        return reject('archive_too_large', 'Archive expands beyond the allowed size.');
    }

    if (localOffset + 30 > dirOffset || buf.readUInt32LE(localOffset) !== LOCAL)
      return unreadable("An entry's local header is missing.");
    const dataStart =
      localOffset +
      30 +
      buf.readUInt16LE(localOffset + 26) +
      buf.readUInt16LE(localOffset + 28);
    const end = dataStart + compressedSize;
    if (end > dirOffset) return unreadable("An entry's data is truncated.");
    ranges.push({ start: localOffset, end });
    compressedTotal += compressedSize;
    if (unread === undefined) readCompressed += compressedSize;
    entries.push({
      name,
      flags,
      method,
      compressedSize,
      size,
      dataStart,
      ...(unread ? { unread } : {}),
    });
  }

  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].start < ranges[i - 1].end)
      return reject('archive_overlap', 'Archive entries share or overlap their data.');
  }
  if (compressedTotal > buf.length)
    return reject('archive_overlap', 'Archive entries share or overlap their data.');

  if (
    limits.maxRatio !== undefined &&
    total > RATIO_FLOOR_BYTES &&
    total / Math.max(readCompressed, 1) > limits.maxRatio
  ) {
    return reject('archive_ratio', 'Archive compression ratio is implausibly high.');
  }
  return { ok: true, entries };
}

export function unreadableEntry(entry: ZipEntryInfo): 'encrypted' | 'method' | null {
  if (entry.flags & 0x1) return 'encrypted';
  return entry.method === STORED || entry.method === DEFLATE ? null : 'method';
}

export type InflatedEntry = { ok: true; bytes: Buffer } | { ok: false; message: string };

export function inflateEntry(buf: Buffer, entry: ZipEntryInfo): InflatedEntry {
  if (entry.unread)
    return { ok: false, message: `${entry.name}: is not an entry to inflate.` };
  const data = buf.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let bytes: Buffer;
  if (entry.method === STORED) {
    bytes = Buffer.from(data);
  } else {
    try {
      bytes = inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) });
    } catch {
      return {
        ok: false,
        message: `${entry.name}: could not be inflated within its declared size.`,
      };
    }
  }
  if (bytes.length !== entry.size)
    return {
      ok: false,
      message: `${entry.name}: inflated size does not match the archive's directory.`,
    };
  return { ok: true, bytes };
}

export function verifyZip(buf: Buffer, limits: ZipLimits): ZipInspection {
  const inspected = inspectZip(buf, limits);
  if (!inspected.ok) return inspected;
  for (const entry of inspected.entries) {
    if (entry.unread) continue;
    const inflated = inflateEntry(buf, entry);
    if (!inflated.ok)
      return { ok: false, code: 'archive_size_mismatch', message: inflated.message };
  }
  return inspected;
}
