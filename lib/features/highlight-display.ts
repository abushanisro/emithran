export interface HighlightFeature {
  feature_type: string;
  label?: string;
  diameter_mm?: number;
  radius_mm?: number;
}

export function highlightLabel(feature: HighlightFeature): string {
  if (feature.label) return feature.label;
  if (feature.feature_type === 'SimpleHole' && feature.diameter_mm != null)
    return `Ø${feature.diameter_mm.toFixed(1)}mm`;
  if (/bend/i.test(feature.feature_type))
    return `R${feature.radius_mm?.toFixed(1) ?? '?'}mm bend`;
  return feature.feature_type;
}

export interface FaceTriangles {
  tri_start: number;
  tri_count: number;
}

export function uniqueOccurrenceTriangles(
  occurrences: readonly ({ face_ids?: readonly number[] } | undefined)[],
  faces: ReadonlyMap<number, FaceTriangles>,
  skip?: number | null,
): number[] {
  const seenFaces = new Set<number>();
  const result: number[] = [];
  occurrences.forEach((occ, index) => {
    if (!occ || index === skip) return;
    for (const faceId of occ.face_ids ?? []) {
      if (seenFaces.has(faceId)) continue;
      seenFaces.add(faceId);
      const entry = faces.get(faceId);
      if (!entry || entry.tri_count <= 0) continue;
      for (let t = entry.tri_start; t < entry.tri_start + entry.tri_count; t++)
        result.push(t);
    }
  });
  return result;
}

type Xyz = [number, number, number];

export function withFaceCentroids<
  H extends { occurrences: { centroid: Xyz; face_ids?: readonly number[] }[] },
>(
  highlight: H,
  positions: ArrayLike<number>,
  index: ArrayLike<number> | null,
  faces: ReadonlyMap<number, FaceTriangles>,
): H & {
  bbox_centered?: { x_min: number; x_max: number; y_min: number; y_max: number };
} {
  const at = (i: number): number => positions[i] ?? Number.NaN;
  const vertex = (t: number, k: number): Xyz => {
    const v = index ? (index[t * 3 + k] ?? -1) : t * 3 + k;
    return [at(v * 3), at(v * 3 + 1), at(v * 3 + 2)];
  };
  let xMin = Infinity,
    xMax = -Infinity,
    yMin = Infinity,
    yMax = -Infinity;
  const occurrences = highlight.occurrences.map((occ) => {
    let area = 0,
      sx = 0,
      sy = 0,
      sz = 0;
    for (const faceId of occ.face_ids ?? []) {
      const entry = faces.get(faceId);
      if (!entry) continue;
      for (let t = entry.tri_start; t < entry.tri_start + entry.tri_count; t++) {
        const [ax, ay, az] = vertex(t, 0),
          [bx, by, bz] = vertex(t, 1),
          [cx, cy, cz] = vertex(t, 2);
        if (![ax, ay, az, bx, by, bz, cx, cy, cz].every(Number.isFinite)) continue;
        const [ux, uy, uz, wx, wy, wz] = [
          bx - ax,
          by - ay,
          bz - az,
          cx - ax,
          cy - ay,
          cz - az,
        ];
        const s =
          0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
        sx += (s * (ax + bx + cx)) / 3;
        sy += (s * (ay + by + cy)) / 3;
        sz += (s * (az + bz + cz)) / 3;
        area += s;
        xMin = Math.min(xMin, ax, bx, cx);
        xMax = Math.max(xMax, ax, bx, cx);
        yMin = Math.min(yMin, ay, by, cy);
        yMax = Math.max(yMax, ay, by, cy);
      }
    }
    return area > 0
      ? { ...occ, centroid: [sx / area, sy / area, sz / area] as Xyz }
      : occ;
  });
  return {
    ...highlight,
    occurrences,
    ...(xMin <= xMax
      ? { bbox_centered: { x_min: xMin, x_max: xMax, y_min: yMin, y_max: yMax } }
      : {}),
  };
}
