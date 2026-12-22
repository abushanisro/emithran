import { inflateEntry, inspectZip, unreadableEntry, type ZipLimits } from './inspect-zip';

export type ArchiveLimits = ZipLimits;

export interface ArchiveEntry {
  name: string;
  path: string;
  bytes: Buffer;
}

export interface UnreadEntry {
  name: string;
  path: string;
  why: 'kind' | 'size';
}

export type ExpandedArchive =
  | {
      ok: true;
      root: string;
      entries: ArchiveEntry[];
      skipped: { path: string; reason: string }[];
      unread: UnreadEntry[];
    }
  | {
      ok: false;
      code:
        | 'archive_unreadable'
        | 'archive_encrypted'
        | 'archive_entry_too_large'
        | 'archive_too_large'
        | 'archive_empty';
      message: string;
    };

export const NESTED_ARCHIVE_REASON =
  'an archive inside the archive is not unpacked: unpack it and zip the files it holds';

const PACKED_ARCHIVE = /\.(zip|rar|7z|tar|gz|tgz|bz2|tbz|tbz2|xz|txz|zst|cab|arj|lzh)$/i;

export function archiveRootName(fileName: string): string {
  const stem = fileName
    .replace(/\.zip$/i, '')
    .replace(/[\\/]/g, ' ')
    .trim();
  return stem.length > 0 ? stem : 'Design pack';
}

export function isZipName(fileName: string): boolean {
  return /\.zip$/i.test(fileName);
}

export function isPackedArchiveName(fileName: string): boolean {
  return PACKED_ARCHIVE.test(fileName);
}

export function emptyArchiveMessage(nestedPaths: readonly string[]): string {
  if (nestedPaths.length === 0) return 'The archive holds no files.';
  const names =
    nestedPaths
      .slice(0, 3)
      .map((p) => p.slice(p.lastIndexOf('/') + 1))
      .join(', ') + (nestedPaths.length > 3 ? ` and ${nestedPaths.length - 3} more` : '');
  const one = nestedPaths.length === 1;
  return `The archive holds only ${names}, and an archive inside an archive is not unpacked. Unpack ${one ? 'it' : 'them'} and zip the files ${one ? 'it holds' : 'they hold'}.`;
}

function isSystemEntry(entryName: string): boolean {
  const segments = entryName.split('/');
  const name = segments[segments.length - 1];
  return (
    segments[0] === '__MACOSX' ||
    name.startsWith('._') ||
    name === '.DS_Store' ||
    name === 'Thumbs.db'
  );
}

export function expandArchive(
  fileName: string,
  buf: Buffer,
  limits: ArchiveLimits,
): ExpandedArchive {
  const unreadable = (message: string): ExpandedArchive => ({
    ok: false,
    code: 'archive_unreadable',
    message,
  });
  const inspected = inspectZip(buf, limits);
  if (!inspected.ok) {
    const { code, message } = inspected;
    if (
      code === 'archive_entry_too_large' ||
      code === 'archive_too_large' ||
      code === 'archive_encrypted'
    )
      return { ok: false, code, message };
    return unreadable(message);
  }

  const root = archiveRootName(fileName);
  const entries: ArchiveEntry[] = [];
  const skipped: { path: string; reason: string }[] = [];
  const unread: UnreadEntry[] = [];
  for (const entry of inspected.entries) {
    if (entry.name.endsWith('/')) continue;
    const segments = entry.name.split('/');
    const path = `${root}/${entry.name}`;
    const name = segments[segments.length - 1];
    if (isSystemEntry(entry.name)) {
      skipped.push({ path, reason: 'system metadata written by the archiving tool' });
      continue;
    }
    if (isPackedArchiveName(name)) {
      skipped.push({ path, reason: NESTED_ARCHIVE_REASON });
      continue;
    }
    if (entry.unread) {
      unread.push({ name, path, why: entry.unread });
      continue;
    }
    const inflated = inflateEntry(buf, entry);
    if (!inflated.ok) return unreadable(inflated.message);
    entries.push({ name, path, bytes: inflated.bytes });
  }
  if (entries.length === 0 && unread.length === 0) {
    const nested = skipped
      .filter((s) => s.reason === NESTED_ARCHIVE_REASON)
      .map((s) => s.path);
    return { ok: false, code: 'archive_empty', message: emptyArchiveMessage(nested) };
  }
  return { ok: true, root, entries, skipped, unread };
}

export interface PickLimits {
  suffixes: readonly string[];
  maxEntries: number;
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export interface PickedEntry {
  name: string;
  path: string;
  bytes: Buffer;
}

export type LeftWhy =
  'encrypted' | 'method' | 'empty' | 'size' | 'count' | 'total' | 'damaged';

export type PickedArchive =
  | {
      ok: true;
      picked: PickedEntry[];
      left: { name: string; path: string; why: LeftWhy }[];
    }
  | { ok: false; message: string };

export function pickFromArchive(buf: Buffer, limits: PickLimits): PickedArchive {
  const inspected = inspectZip(buf, {
    maxEntries: limits.maxEntries,
    maxEntryBytes: 0,
    maxTotalBytes: 0,
    readSuffixes: [],
  });
  if (!inspected.ok) return { ok: false, message: inspected.message };

  const wanted = inspected.entries
    .filter(
      (entry) =>
        !entry.name.endsWith('/') &&
        !isSystemEntry(entry.name) &&
        limits.suffixes.some((suffix) => entry.name.toLowerCase().endsWith(suffix)),
    )
    .sort((a, b) => a.size - b.size || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const picked: PickedEntry[] = [];
  const left: { name: string; path: string; why: LeftWhy }[] = [];
  let total = 0;
  for (const entry of wanted) {
    const name = entry.name.slice(entry.name.lastIndexOf('/') + 1);
    const leave = (why: LeftWhy): void => {
      left.push({ name, path: entry.name, why });
    };
    const unreadable = unreadableEntry(entry);
    if (unreadable) {
      leave(unreadable);
      continue;
    }
    if (entry.size === 0) {
      leave('empty');
      continue;
    }
    if (entry.size > limits.maxFileBytes) {
      leave('size');
      continue;
    }
    if (picked.length >= limits.maxFiles) {
      leave('count');
      continue;
    }
    if (total + entry.size > limits.maxTotalBytes) {
      leave('total');
      continue;
    }
    const { unread: _never, ...readable } = entry;
    const inflated = inflateEntry(buf, readable);
    if (!inflated.ok) {
      leave('damaged');
      continue;
    }
    total += entry.size;
    picked.push({ name, path: entry.name, bytes: inflated.bytes });
  }
  return { ok: true, picked, left };
}
