import MANIFEST from './memory-reference-domains.json';

interface MemoryDomain {
  key: string;
  label: string;
  folder: string;
  sourceVersion: string;
  processGroup: string | null;
  stagedBy: string;
}

export const MEMORY_DOMAINS: readonly MemoryDomain[] = MANIFEST.domains as MemoryDomain[];

export const RESEARCHED_DOMAINS: readonly {
  key: string;
  label: string;
  sourceVersion: string;
}[] = [
  { key: 'vacuum_casting', label: 'Vacuum Casting', sourceVersion: '2026-VacuumCasting' },
];

type DomainConfig = {
  label: string;
  table: 'sm_reference_data' | 'im_reference_data' | 'machining_reference_data';
  versions: readonly string[] | null;
  excludeVersions: readonly string[] | null;
};

export const REFERENCE_DOMAINS: Readonly<Record<string, DomainConfig>> = {
  sheet_metal: {
    label: 'Sheet Metal',
    table: 'sm_reference_data',
    versions: null,
    excludeVersions: null,
  },
  machining: {
    label: 'Machining',
    table: 'machining_reference_data',
    versions: null,
    excludeVersions: [...MEMORY_DOMAINS, ...RESEARCHED_DOMAINS].map(
      (d) => d.sourceVersion,
    ),
  },
  ...Object.fromEntries(
    [...MEMORY_DOMAINS, ...RESEARCHED_DOMAINS].map((d) => [
      d.key,
      {
        label: d.label,
        table: 'machining_reference_data' as const,
        versions: [d.sourceVersion],
        excludeVersions: null,
      },
    ]),
  ),
};

export type ReferenceDomain = string;

export const isReferenceDomain = (d: unknown): d is ReferenceDomain =>
  typeof d === 'string' && Object.prototype.hasOwnProperty.call(REFERENCE_DOMAINS, d);

export const REFERENCE_GROUP_DOMAIN: Readonly<Record<string, ReferenceDomain>> =
  Object.fromEntries(
    MEMORY_DOMAINS.filter((d) => d.processGroup).map((d) => [d.processGroup!, d.key]),
  );

export const referenceDomainList = () =>
  Object.entries(REFERENCE_DOMAINS).map(([key, d]) => ({ key, label: d.label }));
