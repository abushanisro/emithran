import type { FaceGraph, FeatureNodeV2 } from '@/lib/types/manufacturing';

export interface PickedInstance {
  featureId: string;
  occurrenceIndex: number;
}
export interface PickedFace {
  faceId: number;
}
export type ModelPick = PickedInstance | PickedFace;

export const isFacePick = (p: ModelPick): p is PickedFace => 'faceId' in p;
export const instancePicks = (picks: readonly ModelPick[]): PickedInstance[] =>
  picks.filter((p): p is PickedInstance => !isFacePick(p));
export const loosePickedFaces = (picks: readonly ModelPick[]): number[] =>
  picks.filter(isFacePick).map((p) => p.faceId);

export const PICKS_ID_PREFIX = 'picks:';
export const isPicksHighlight = (id: string | null | undefined): boolean =>
  !!id?.startsWith(PICKS_ID_PREFIX);

const keyOf = (p: ModelPick) =>
  isFacePick(p)
    ? `face#${String(p.faceId)}`
    : `${p.featureId}#${String(p.occurrenceIndex)}`;
const same = (a: ModelPick, b: ModelPick) => keyOf(a) === keyOf(b);
export const picksKey = (picks: readonly ModelPick[]): string =>
  picks.map(keyOf).join(',');

export function togglePick(picks: readonly ModelPick[], hit: ModelPick): ModelPick[] {
  return picks.some((p) => same(p, hit))
    ? picks.filter((p) => !same(p, hit))
    : [...picks, hit];
}

export function toggleGroup(
  picks: readonly ModelPick[],
  group: readonly ModelPick[],
): ModelPick[] {
  const picked = (g: ModelPick) => picks.some((p) => same(p, g));
  if (group.every(picked)) return picks.filter((p) => !group.some((g) => same(p, g)));
  return [...picks, ...group.filter((g) => !picked(g))];
}

export function wholeFeaturePicks(
  feature: Pick<FeatureNodeV2, 'id' | 'occurrences'>,
): PickedInstance[] {
  return feature.occurrences.map((_, occurrenceIndex) => ({
    featureId: feature.id,
    occurrenceIndex,
  }));
}

export function unpickedInstances(
  picks: readonly ModelPick[],
  features: readonly FeatureNodeV2[],
): number {
  const instances = instancePicks(picks);
  const ids = new Set(instances.map((p) => p.featureId));
  const all = features
    .filter((f) => ids.has(f.id))
    .reduce((n, f) => n + f.occurrences.length, 0);
  const valid = instances.filter((p) =>
    features.some((f) => f.id === p.featureId && f.occurrences[p.occurrenceIndex]),
  ).length;
  return Math.max(0, all - valid);
}

export function completedPicks(
  picks: readonly ModelPick[],
  features: readonly FeatureNodeV2[],
): ModelPick[] {
  const ids = new Set(instancePicks(picks).map((p) => p.featureId));
  return [
    ...features.filter((f) => ids.has(f.id)).flatMap(wholeFeaturePicks),
    ...picks.filter(isFacePick),
  ];
}

const surfaceKind = (surfaceType: string) =>
  surfaceType.toLowerCase().replace(/[^a-z]/g, '');

export function looseFacesLike(
  picked: readonly number[],
  faceGraph: FaceGraph | null | undefined,
  facesInNoFeature: readonly number[],
): number[] {
  const kinds = new Set(
    picked.flatMap((id) => {
      const face = faceGraph?.face_attributes[id];
      return face ? [surfaceKind(face.surface_type)] : [];
    }),
  );
  if (!faceGraph || kinds.size === 0) return [];
  return facesInNoFeature.filter((id) => {
    const face = faceGraph.face_attributes[id];
    return !!face && kinds.has(surfaceKind(face.surface_type));
  });
}

interface Lit {
  occurrences?: readonly { face_ids?: readonly number[] }[];
}

export function picksOfHighlight(
  highlight: Lit | null | undefined,
  features: readonly FeatureNodeV2[],
): PickedInstance[] {
  const lit = new Set((highlight?.occurrences ?? []).flatMap((o) => o.face_ids ?? []));
  if (lit.size === 0) return [];
  return features.flatMap((f) =>
    f.occurrences.flatMap((o, occurrenceIndex) =>
      o.face_ids.length > 0 && o.face_ids.every((id) => lit.has(id))
        ? [{ featureId: f.id, occurrenceIndex }]
        : [],
    ),
  );
}

export function facesOfPicks(
  picks: readonly ModelPick[],
  features: readonly FeatureNodeV2[],
): number[] {
  const byId = new Map(features.map((f) => [f.id, f]));
  return [
    ...new Set(
      picks.flatMap((p) =>
        isFacePick(p)
          ? [p.faceId]
          : (byId.get(p.featureId)?.occurrences[p.occurrenceIndex]?.face_ids ?? []),
      ),
    ),
  ];
}

export function picksHighlight(
  picks: readonly ModelPick[],
  features: readonly FeatureNodeV2[],
): FeatureNodeV2 | null {
  const byId = new Map(features.map((f) => [f.id, f]));
  interface Found {
    pick: ModelPick;
    feature: FeatureNodeV2 | null;
    occurrence: FeatureNodeV2['occurrences'][number];
  }
  const found = picks.flatMap((p): Found[] => {
    if (isFacePick(p))
      return [
        {
          pick: p,
          feature: null,
          occurrence: { centroid: [0, 0, 0], face_ids: [p.faceId] },
        },
      ];
    const feature = byId.get(p.featureId);
    const occurrence = feature?.occurrences[p.occurrenceIndex];
    return feature && occurrence ? [{ pick: p, feature, occurrence }] : [];
  });
  const first = found[0];
  if (!first) return null;
  const id = `${PICKS_ID_PREFIX}${picksKey(found.map((x) => x.pick))}`;
  const occurrences = found.map((x) => x.occurrence);
  const owner = first.feature;
  if (owner && found.every((x) => x.feature?.id === owner.id))
    return { ...owner, id, occurrences };
  return { id, feature_type: 'PlanarFace', occurrences };
}
