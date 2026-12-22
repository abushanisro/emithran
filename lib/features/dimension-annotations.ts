import type { PmiItem } from '@/lib/features/pmi-frames';
import type { PmiGraphic } from '@/lib/features/pmi-graphics';
import {
  describeRecord,
  STATUS_LABEL,
  widthRecordOfSlot,
  type PmiRecordView,
} from '@/lib/features/pmi-records';

export type AnnotationKind = 'diameter' | 'radius' | 'slot';

export interface DimensionTolerance {
  lowerMm: number;
  upperMm: number;
  callout: string | null;
}

export interface PmiDimension {
  callout?: string | null | undefined;
  kind?: string | undefined;
  nominal_mm?: number | undefined;
  lower_mm?: number | null | undefined;
  upper_mm?: number | null | undefined;
  basic?: boolean | undefined;
}
export type AnnotationMode = 'off' | 'diameter' | 'radius' | 'all' | 'pmi' | 'graphics';

export interface DimensionAnnotation {
  id: string;
  kind: AnnotationKind;
  valueMm: number;
  label: string;
  faceIds: number[];
  count: number;
  instances: number[][];
  tolerance: DimensionTolerance | null;
  pmiNote: string | null;
  featureType: string;
}

interface StoredFeature {
  type?: string | undefined;
  variant?: string | null | undefined;
  params?: Record<string, unknown> | undefined;
  face_ids?: unknown;
}
interface StoredV2Feature {
  feature_type?: string | undefined;
  diameter_mm?: unknown;
  radius_mm?: unknown;
  occurrences?:
    | ReadonlyArray<{ centroid?: unknown; face_ids?: unknown; radius_mm?: unknown }>
    | undefined;
}
export interface AnnotationSource {
  machining_features?:
    { features?: ReadonlyArray<StoredFeature> | undefined } | null | undefined;
  feature_graph_v2?:
    { features?: ReadonlyArray<StoredV2Feature> | undefined } | null | undefined;
  pmi?:
    | {
        dimensions?: ReadonlyArray<PmiDimension> | undefined;
        items?: ReadonlyArray<PmiItem> | undefined;
        graphics?: ReadonlyArray<PmiGraphic> | undefined;
        graphics_origin?: readonly [number, number, number] | undefined;
        records?: ReadonlyArray<PmiRecordView> | undefined;
      }
    | null
    | undefined;
}

const SAME_SIZE_MM = 0.01;
const SAME_POSITION_MM = 0.05;

const pos = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
const faces = (v: unknown): number[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n >= 0))].sort(
        (a, b) => a - b,
      )
    : [];
const point = (v: unknown): [number, number, number] | null =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? (v as [number, number, number])
    : null;

export function formatDimension(mm: number): string {
  return String(Number(mm.toFixed(2)));
}

interface Candidate {
  kind: AnnotationKind;
  valueMm: number;
  slotLengthMm?: number;
  diameters?: number[];
  faceIds: number[];
  featureType: string;
  centroid: [number, number, number] | null;
}

function fromMachining(features: ReadonlyArray<StoredFeature>): Candidate[] {
  const out: Candidate[] = [];
  for (const f of features) {
    const p = f.params ?? {};
    const faceIds = faces(f.face_ids);
    if (faceIds.length === 0) continue;
    const centroid = point(p['centroid']);
    if (f.type === 'SimpleHole' && f.variant !== 'pcd_pattern') {
      const d = pos(p['diameter_mm']);
      if (d)
        out.push({
          kind: 'diameter',
          valueMm: d,
          faceIds,
          featureType: f.type,
          centroid,
        });
    } else if (f.type === 'MultiStepHole') {
      const steps = Array.isArray(p['steps'])
        ? (p['steps'] as Array<{ diameter_mm?: unknown }>).map((s) => pos(s.diameter_mm))
        : [];
      const ds = (
        steps.length > 0
          ? steps
          : [pos(p['counterbore_diameter_mm']), pos(p['bore_diameter_mm'])]
      )
        .filter((d): d is number => d != null)
        .sort((a, b) => b - a);
      if (ds.length > 0)
        out.push({
          kind: 'diameter',
          valueMm: ds[0]!,
          diameters: ds,
          faceIds,
          featureType: f.type,
          centroid,
        });
    } else if (f.type === 'Slot' && f.variant === 'straight') {
      const w = pos(p['width_mm']),
        l = pos(p['length_mm']);
      if (w && l)
        out.push({
          kind: 'slot',
          valueMm: w,
          slotLengthMm: l,
          faceIds,
          featureType: f.type,
          centroid,
        });
    } else if (f.type === 'Edge' && f.variant === 'countersink') {
      const d = pos(p['entry_diameter_mm']);
      if (d)
        out.push({
          kind: 'diameter',
          valueMm: d,
          faceIds,
          featureType: f.type,
          centroid,
        });
    } else if (f.type === 'Edge' && f.variant === 'round') {
      const r = pos(p['radius_mm']);
      if (r)
        out.push({ kind: 'radius', valueMm: r, faceIds, featureType: f.type, centroid });
    } else if (f.type === 'Ring' && f.variant === 'outer_diameter') {
      const d = pos(p['diameter_mm']);
      if (d)
        out.push({
          kind: 'diameter',
          valueMm: d,
          faceIds,
          featureType: f.type,
          centroid,
        });
    }
  }
  return out;
}

function fromSheetMetal(features: ReadonlyArray<StoredV2Feature>): Candidate[] {
  const out: Candidate[] = [];
  for (const f of features) {
    const kind: AnnotationKind | null =
      f.feature_type === 'SimpleHole'
        ? 'diameter'
        : f.feature_type === 'StraightBend'
          ? 'radius'
          : null;
    if (!kind) continue;
    for (const o of f.occurrences ?? []) {
      const value = pos(
        kind === 'diameter' ? f.diameter_mm : (o.radius_mm ?? f.radius_mm),
      );
      const faceIds = faces(o.face_ids);
      if (value && faceIds.length > 0)
        out.push({
          kind,
          valueMm: value,
          faceIds,
          featureType: f.feature_type!,
          centroid: point(o.centroid),
        });
    }
  }
  return out;
}

const dist = (a: [number, number, number], b: [number, number, number]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function samePhysicalFeature(a: Candidate, b: Candidate): boolean {
  if (a.kind !== b.kind || Math.abs(a.valueMm - b.valueMm) > SAME_SIZE_MM) return false;
  if (a.faceIds.some((id) => b.faceIds.includes(id))) return true;
  return (
    a.centroid != null &&
    b.centroid != null &&
    dist(a.centroid, b.centroid) <= SAME_POSITION_MM
  );
}

function merge(candidates: Candidate[]): Candidate[] {
  const merged: Candidate[] = [];
  for (const c of candidates) {
    const into = merged.find((m) => samePhysicalFeature(m, c));
    if (!into) {
      merged.push({ ...c, faceIds: [...c.faceIds] });
      continue;
    }
    into.faceIds = [...new Set([...into.faceIds, ...c.faceIds])].sort((x, y) => x - y);
  }
  for (let i = 0; i < merged.length; i++) {
    for (let j = i + 1; j < merged.length; j++) {
      if (samePhysicalFeature(merged[i]!, merged[j]!)) {
        merged[i]!.faceIds = [
          ...new Set([...merged[i]!.faceIds, ...merged[j]!.faceIds]),
        ].sort((x, y) => x - y);
        merged.splice(j, 1);
        j = i;
      }
    }
  }
  return merged;
}

export function buildDimensionAnnotations(
  source: AnnotationSource | null | undefined,
): DimensionAnnotation[] {
  const machining = source?.machining_features?.features ?? [];
  const candidates =
    machining.length > 0
      ? fromMachining(machining)
      : fromSheetMetal(source?.feature_graph_v2?.features ?? []);

  const groups = new Map<string, Candidate[]>();
  for (const c of merge(candidates)) {
    const key = `${c.kind}|${labelOf(c)}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].map((members) => {
    const first = members[0]!;
    const faceIds = [...new Set(members.flatMap((m) => m.faceIds))].sort((a, b) => a - b);
    const label = labelOf(first);
    const tolerance =
      first.kind !== 'slot' && !first.diameters
        ? toleranceFor(first.kind, first.valueMm, source?.pmi?.dimensions)
        : null;
    const faceIdsAll = [...new Set(members.flatMap((m) => m.faceIds))];
    const pmiNote =
      first.kind === 'slot'
        ? slotPmiNote(first.valueMm, source?.pmi?.items, source?.pmi?.records, faceIdsAll)
        : null;
    return {
      id: `${first.kind === 'diameter' ? 'd' : first.kind === 'slot' ? 's' : 'r'}${formatDimension(first.valueMm)}-f${String(first.faceIds[0])}`,
      kind: first.kind,
      valueMm: first.valueMm,
      label: `${members.length > 1 ? `${members.length}× ` : ''}${label}${tolerance ? ` ${formatTolerance(tolerance)}` : ''}`,
      faceIds,
      count: members.length,
      instances: members.map((m) => m.faceIds),
      tolerance,
      pmiNote,
      featureType: first.featureType,
    };
  });
}

const SAME_NOMINAL_MM = 0.005;

export function toleranceFor(
  kind: AnnotationKind,
  valueMm: number,
  dimensions: ReadonlyArray<PmiDimension> | undefined,
): DimensionTolerance | null {
  const same = (dimensions ?? []).filter(
    (d) =>
      d.kind === kind &&
      d.nominal_mm != null &&
      Math.abs(d.nominal_mm - valueMm) <= SAME_NOMINAL_MM,
  );
  const only = same.length === 1 ? same[0]! : null;
  if (!only || only.basic || only.lower_mm == null || only.upper_mm == null) return null;
  return {
    lowerMm: only.lower_mm,
    upperMm: only.upper_mm,
    callout: only.callout ?? null,
  };
}

export function formatTolValue(mm: number): string {
  return String(Number(mm.toFixed(4)));
}

export function formatTolerance(t: DimensionTolerance): string {
  if (Math.abs(t.upperMm + t.lowerMm) < 1e-9) return `±${formatTolValue(t.upperMm)}`;
  const sign = (v: number) => (v >= 0 ? '+' : '−');
  return `${sign(t.upperMm)}${formatTolValue(Math.abs(t.upperMm))}/${sign(t.lowerMm)}${formatTolValue(Math.abs(t.lowerMm))}`;
}

function slotPmiNote(
  widthMm: number,
  items: ReadonlyArray<PmiItem> | undefined,
  records: ReadonlyArray<PmiRecordView> | undefined,
  slotFaceIds: readonly number[],
): string | null {
  const record = widthRecordOfSlot(records, slotFaceIds);
  if (
    record &&
    record.nominal?.value != null &&
    Math.abs(record.nominal.value - widthMm) <= SAME_NOMINAL_MM
  ) {
    return `PMI Width ${describeRecord(record)} · ${STATUS_LABEL[record.validation.status]}`;
  }
  const hit = (items ?? []).find(
    (i) =>
      i.kind === 'label_only' &&
      i.dimension_kind === 'width' &&
      i.nominal_mm != null &&
      Math.abs(i.nominal_mm - widthMm) <= SAME_NOMINAL_MM,
  );
  return hit
    ? `PMI: ${hit.label ?? 'Width'} = ${formatDimension(hit.nominal_mm!)} is a label-only callout: any tolerance on it is drawn in the PMI graphics, not stored as data`
    : null;
}

function labelOf(c: Candidate): string {
  if (c.kind === 'slot')
    return `Slot ${formatDimension(c.valueMm)} × ${formatDimension(c.slotLengthMm ?? c.valueMm)}`;
  const prefix = c.kind === 'diameter' ? 'Ø' : 'R';
  return c.diameters && c.diameters.length > 1
    ? c.diameters.map((d) => `Ø${formatDimension(d)}`).join(' / ')
    : `${prefix}${formatDimension(c.valueMm)}`;
}

export function visibleAnnotations(
  all: readonly DimensionAnnotation[],
  mode: AnnotationMode,
  pmiIds: ReadonlySet<string> = new Set(),
): DimensionAnnotation[] {
  if (mode === 'off' || mode === 'graphics') return [];
  if (mode === 'pmi')
    return all.filter(
      (a) => a.tolerance !== null || a.pmiNote !== null || pmiIds.has(a.id),
    );
  return mode === 'all' ? [...all] : all.filter((a) => a.kind === mode);
}
