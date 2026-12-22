import type { BufferGeometry } from 'three';

export function centreGeometry<G extends BufferGeometry>(geometry: G): G {
  geometry.center();
  geometry.computeBoundingBox();
  return geometry;
}
