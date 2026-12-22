import type { FaceMapEntry } from '@/lib/types/manufacturing';

export interface FaceIndex {
  triStart: Int32Array;
  triCount: Int32Array;
  triTotal: number;
}

export function buildFaceIndex(
  faceMap: readonly FaceMapEntry[],
  triTotal: number,
): FaceIndex {
  let maxId = -1;
  for (const e of faceMap) if (e.face_id > maxId) maxId = e.face_id;
  const triStart = new Int32Array(maxId + 1).fill(-1);
  const triCount = new Int32Array(maxId + 1);
  for (const e of faceMap) {
    if (
      e.face_id < 0 ||
      e.tri_count <= 0 ||
      e.tri_start < 0 ||
      e.tri_start + e.tri_count > triTotal
    )
      continue;
    triStart[e.face_id] = e.tri_start;
    triCount[e.face_id] = e.tri_count;
  }
  return { triStart, triCount, triTotal };
}

export function trianglesOfFaces(
  index: FaceIndex,
  faceIds: readonly number[],
): Int32Array {
  const seen = new Set<number>();
  for (const id of faceIds) {
    if (!Number.isInteger(id) || id < 0 || id >= index.triStart.length) continue;
    const start = index.triStart[id]!;
    if (start < 0) continue;
    seen.add(id);
  }
  const ids = [...seen].sort((a, b) => index.triStart[a]! - index.triStart[b]!);
  let total = 0;
  for (const id of ids) total += index.triCount[id]!;
  const out = new Int32Array(total);
  let n = 0;
  for (const id of ids) {
    const start = index.triStart[id]!;
    for (let t = 0; t < index.triCount[id]!; t++) out[n++] = start + t;
  }
  return out;
}

export function subsetPositions(
  positions: Float32Array,
  triangles: Int32Array,
): Float32Array {
  const out = new Float32Array(triangles.length * 9);
  for (let i = 0; i < triangles.length; i++) {
    out.set(positions.subarray(triangles[i]! * 9, triangles[i]! * 9 + 9), i * 9);
  }
  return out;
}

export function boundaryEdges(
  positions: Float32Array,
  triangles: Int32Array,
  weldMm = 1e-4,
): Float32Array {
  const vertexId = new Map<string, number>();
  const coords: number[] = [];
  const idOf = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x / weldMm)},${Math.round(y / weldMm)},${Math.round(z / weldMm)}`;
    let id = vertexId.get(key);
    if (id === undefined) {
      id = vertexId.size;
      vertexId.set(key, id);
      coords.push(x, y, z);
    }
    return id;
  };

  const edgeSlot = new Map<number, number>();
  const endA: number[] = [];
  const endB: number[] = [];
  const uses: number[] = [];
  const tri = new Array<number>(3);
  for (const t of triangles) {
    for (let v = 0; v < 3; v++) {
      const o = t * 9 + v * 3;
      tri[v] = idOf(positions[o]!, positions[o + 1]!, positions[o + 2]!);
    }
    for (let e = 0; e < 3; e++) {
      const a = tri[e]!;
      const b = tri[(e + 1) % 3]!;
      if (a === b) continue;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * 0x4000000 + hi;
      const slot = edgeSlot.get(key);
      if (slot === undefined) {
        edgeSlot.set(key, uses.length);
        endA.push(lo);
        endB.push(hi);
        uses.push(1);
      } else {
        uses[slot]! += 1;
      }
    }
  }

  const out: number[] = [];
  for (let slot = 0; slot < uses.length; slot++) {
    if (uses[slot] !== 1) continue;
    const a = endA[slot]!;
    const b = endB[slot]!;
    out.push(
      coords[a * 3]!,
      coords[a * 3 + 1]!,
      coords[a * 3 + 2]!,
      coords[b * 3]!,
      coords[b * 3 + 1]!,
      coords[b * 3 + 2]!,
    );
  }
  return Float32Array.from(out);
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

export function boundsOf(positions: Float32Array, triangles: Int32Array): Bounds | null {
  if (triangles.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) {
    for (let v = 0; v < 3; v++) {
      for (let k = 0; k < 3; k++) {
        const value = positions[t * 9 + v * 3 + k]!;
        if (value < min[k]!) min[k] = value;
        if (value > max[k]!) max[k] = value;
      }
    }
  }
  return { min, max };
}

export function boundsOfPositions(positions: Float32Array): Bounds | null {
  if (positions.length < 3) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const value = positions[i + k]!;
      if (value < min[k]!) min[k] = value;
      if (value > max[k]!) max[k] = value;
    }
  }
  return { min, max };
}
