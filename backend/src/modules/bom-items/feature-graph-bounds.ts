import { BadRequestException } from '@nestjs/common';

export const MAX_FEATURE_GRAPH_LIST = 10_000;

export const MAX_PART_FEATURE_COUNT = 10_000;

export const boundedFeatureCount = (n: unknown): number => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v > 0 ? Math.min(v, MAX_PART_FEATURE_COUNT) : 0;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;

function tooLong(list: unknown, what: string): unknown[] {
  if (!Array.isArray(list)) return [];
  if (list.length > MAX_FEATURE_GRAPH_LIST) {
    throw new BadRequestException(
      `featureGraph is too large: ${what} has ${list.length} entries (at most ${MAX_FEATURE_GRAPH_LIST}).`,
    );
  }
  return list;
}

function checkFeatures(features: unknown, where: string): void {
  for (const f of tooLong(features, `${where}.features`)) {
    const feature = obj(f);
    if (!feature) continue;
    tooLong(feature.face_ids, 'a feature face_ids');
    for (const o of tooLong(feature.occurrences, 'a feature occurrences'))
      tooLong(obj(o)?.face_ids, 'an occurrence face_ids');
  }
}

export function assertFeatureGraphBounds(graph: unknown): void {
  const g = obj(graph);
  if (!g) return;
  checkFeatures(obj(g.feature_graph_v2)?.features, 'feature_graph_v2');
  checkFeatures(
    obj(obj(g.machining_features)?.feature_graph_v2)?.features,
    'machining_features.feature_graph_v2',
  );
  const summary = obj(g.summary);
  for (const key of ['holeCount', 'bendCount'] as const) {
    const n = summary?.[key];
    if (typeof n === 'number' && n > MAX_PART_FEATURE_COUNT) {
      throw new BadRequestException(
        `featureGraph is too large: summary.${key} is ${n} (at most ${MAX_PART_FEATURE_COUNT}).`,
      );
    }
  }
  const build = obj(summary?.additiveBuild);
  tooLong(build?.holes, 'additiveBuild.holes');
  tooLong(build?.voids, 'additiveBuild.voids');
}
