export interface Box3Like {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

export interface FitCameraResult {
  center: [number, number, number];
  radius: number;
  distance: number;
  near: number;
  far: number;
  position: [number, number, number];
}

export const DEFAULT_FIT_DIRECTION: readonly [number, number, number] = (() => {
  const [x, y, z] = [1, 0.7, 1];
  const len = Math.sqrt(x * x + y * y + z * z);
  return [x / len, y / len, z / len] as const;
})();

function isEmpty(box: Box3Like): boolean {
  return box.max[0] < box.min[0] || box.max[1] < box.min[1] || box.max[2] < box.min[2];
}

export function fitCameraToBox(
  box: Box3Like,
  fovDegrees: number,
  direction: readonly [number, number, number] = DEFAULT_FIT_DIRECTION,
): FitCameraResult | null {
  if (isEmpty(box)) return null;

  const center: [number, number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  const size: [number, number, number] = [
    box.max[0] - box.min[0],
    box.max[1] - box.min[1],
    box.max[2] - box.min[2],
  ];
  const radius = Math.max(
    Math.sqrt(size[0] ** 2 + size[1] ** 2 + size[2] ** 2) / 2,
    0.01,
  );

  const fovRad = fovDegrees * (Math.PI / 180);
  const distance = (radius / Math.tan(fovRad / 2)) * 1.9;

  const near = Math.max(0.01, distance * 0.001);
  const far = distance * 20;

  const position: [number, number, number] = [
    center[0] + direction[0] * distance,
    center[1] + direction[1] * distance,
    center[2] + direction[2] * distance,
  ];

  return { center, radius, distance, near, far, position };
}
