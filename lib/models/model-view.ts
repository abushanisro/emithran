export type ModelFileKind = 'cad' | 'mesh' | null;

const KIND_BY_EXTENSION: Partial<Record<string, Exclude<ModelFileKind, null>>> = {
  step: 'cad',
  stp: 'cad',
  iges: 'cad',
  igs: 'cad',
  stl: 'mesh',
  obj: 'mesh',
};

export function modelFileKind(path: string | null | undefined): ModelFileKind {
  const extension = /\.([A-Za-z0-9]+)$/
    .exec((path ?? '').split('?')[0] ?? '')?.[1]
    ?.toLowerCase();
  return (extension ? KIND_BY_EXTENSION[extension] : undefined) ?? null;
}

export const MODEL_VIEW_EXPECTED_WITHIN_MS = 15 * 60_000;

export function isAwaitingModelView(
  item: { file3dPath?: string | null | undefined; updatedAt?: string | null | undefined },
  now: number,
): boolean {
  if (modelFileKind(item.file3dPath) !== 'cad') return false;
  const storedAt = Date.parse(item.updatedAt ?? '');
  return Number.isFinite(storedAt) && now - storedAt < MODEL_VIEW_EXPECTED_WITHIN_MS;
}

export function previewPollMs(waitedMs: number): number {
  if (waitedMs < 20_000) return 1_500;
  if (waitedMs < 120_000) return 3_000;
  return 6_000;
}
