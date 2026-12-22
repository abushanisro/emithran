export type PmiRecordStatus =
  'verified' | 'decoded_cross_checked' | 'decoded_unverified' | 'conflict' | 'unresolved';

export interface PmiRecordView {
  annotation_ref: string;
  record_type: 'dimension' | 'gdt' | 'datum';
  dimension_type?: string | null | undefined;
  characteristic?: string | null | undefined;
  nominal?: { value?: number | null | undefined } | null | undefined;
  tolerance?:
    | { lower_mm: number; upper_mm: number; min_mm: number; max_mm: number }
    | null
    | undefined;
  zone?: { value?: number | null | undefined } | null | undefined;
  datum_refs?: readonly string[] | null | undefined;
  letter?: string | null | undefined;
  source?: string | undefined;
  validation: {
    status: PmiRecordStatus;
    automation_ready?: boolean | undefined;
    reasons?: readonly string[] | undefined;
  };
  feature_ref?: { face_ids?: readonly number[] | undefined } | null | undefined;
}

const trim = (n: number) => String(Number(n.toFixed(4)));

export const STATUS_LABEL: Record<PmiRecordStatus, string> = {
  verified: 'verified (native PMI)',
  decoded_cross_checked: 'decoded from drawing, cross-checked: review',
  decoded_unverified: 'decoded from drawing, unverified: review',
  conflict: 'conflict: native and drawing disagree',
  unresolved: 'unresolved: see the drawing',
};

export function describeRecord(r: PmiRecordView): string {
  if (r.record_type === 'dimension') {
    const n = r.nominal?.value;
    if (n == null) return 'value not read';
    const t = r.tolerance;
    if (!t)
      return `${trim(n)}${r.dimension_type === 'width' ? '' : ''} (no tolerance read)`;
    const tol =
      Math.abs(t.upper_mm + t.lower_mm) < 1e-9
        ? `±${trim(t.upper_mm)}`
        : `+${trim(t.upper_mm)}/${trim(t.lower_mm)}`;
    return `${trim(n)} ${tol} (${trim(t.min_mm)}–${trim(t.max_mm)} mm)`;
  }
  if (r.record_type === 'gdt') {
    const z = r.zone?.value;
    return `${r.characteristic ?? 'gdt'} ${z != null ? trim(z) : '?'}${r.datum_refs?.length ? ` ${r.datum_refs.join('-')}` : ''}`;
  }
  return `datum ${r.letter ?? '?'}`;
}

export function recordsNeedingReview(
  records: readonly PmiRecordView[] | null | undefined,
): PmiRecordView[] {
  return (records ?? []).filter(
    (r) =>
      r.validation.status !== 'verified' &&
      !(r.record_type === 'datum' && r.validation.status === 'decoded_cross_checked'),
  );
}

export function widthRecordOfSlot(
  records: readonly PmiRecordView[] | null | undefined,
  slotFaceIds: readonly number[],
): PmiRecordView | null {
  const faces = new Set(slotFaceIds);
  return (
    (records ?? []).find(
      (r) =>
        r.record_type === 'dimension' &&
        r.dimension_type === 'width' &&
        (r.feature_ref?.face_ids ?? []).some((f) => faces.has(f)),
    ) ?? null
  );
}
