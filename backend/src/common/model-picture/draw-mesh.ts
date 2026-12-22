import { MeshError } from './read-mesh';

export interface MeshPicture {
  width: number;
  height: number;
  rgba: Uint8Array;
}

type Vec = readonly [number, number, number];

const normalize = (v: Vec): Vec => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const along = (a: Vec, b: Vec, c: Vec, x: number, y: number, z: number): Vec =>
  normalize([
    a[0] * x + b[0] * y + c[0] * z,
    a[1] * x + b[1] * y + c[1] * z,
    a[2] * x + b[2] * y + c[2] * z,
  ]);

const TOWARD_CAMERA = normalize([1, 0.7, 1]);
const SIDEWAYS = normalize(cross([0, 1, 0], TOWARD_CAMERA));
const UPWARD = cross(TOWARD_CAMERA, SIDEWAYS);
export const VIEW = {
  towardCamera: TOWARD_CAMERA,
  sideways: SIDEWAYS,
  upward: UPWARD,
} as const;
const KEY_LAMP = along(SIDEWAYS, UPWARD, TOWARD_CAMERA, -0.45, 0.7, 0.6);
const FILL_LAMP = along(SIDEWAYS, UPWARD, TOWARD_CAMERA, 0.8, -0.15, 0.45);
const AMBIENT = 0.4;
const KEY_STRENGTH = 0.62;
const FILL_STRENGTH = 0.26;
const PART_COLOUR: Vec = [0x88, 0x99, 0xaa];
const MARGIN = 0.06;
const OUTLINE_SHADE = 0.55;
const DEPTH_STEP = 0.012;

export function drawMesh(
  corners: Float32Array,
  width: number,
  height: number,
): MeshPicture {
  const count = Math.floor(corners.length / 9);

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < count * 9; i += 3) {
    const px = corners[i],
      py = corners[i + 1],
      pz = corners[i + 2];
    const x = px * SIDEWAYS[0] + py * SIDEWAYS[1] + pz * SIDEWAYS[2];
    const y = px * UPWARD[0] + py * UPWARD[1] + pz * UPWARD[2];
    const z = px * TOWARD_CAMERA[0] + py * TOWARD_CAMERA[1] + pz * TOWARD_CAMERA[2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanX = maxX - minX,
    spanY = maxY - minY;
  if (
    ![minX, maxX, minY, maxY, minZ, maxZ].every(Number.isFinite) ||
    Math.max(spanX, spanY) <= 0
  ) {
    throw new MeshError('The model has no size: a picture cannot be drawn from it.');
  }
  const scale = Math.min(
    (width * (1 - 2 * MARGIN)) / (spanX || 1e-9),
    (height * (1 - 2 * MARGIN)) / (spanY || 1e-9),
  );
  const offsetX = width / 2 - ((minX + maxX) / 2) * scale;
  const offsetY = height / 2 + ((minY + maxY) / 2) * scale;

  const depth = new Float32Array(width * height).fill(-Infinity);
  const rgba = new Uint8Array(width * height * 4);

  for (let t = 0; t < count; t++) {
    const i = t * 9;
    const ax = corners[i],
      ay = corners[i + 1],
      az = corners[i + 2];
    const bx = corners[i + 3],
      by = corners[i + 4],
      bz = corners[i + 5];
    const cx = corners[i + 6],
      cy = corners[i + 7],
      cz = corners[i + 8];

    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 0)) continue;
    nx /= length;
    ny /= length;
    nz /= length;
    if (nx * TOWARD_CAMERA[0] + ny * TOWARD_CAMERA[1] + nz * TOWARD_CAMERA[2] < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const light = Math.min(
      1.08,
      AMBIENT +
        KEY_STRENGTH *
          Math.max(0, nx * KEY_LAMP[0] + ny * KEY_LAMP[1] + nz * KEY_LAMP[2]) +
        FILL_STRENGTH *
          Math.max(0, nx * FILL_LAMP[0] + ny * FILL_LAMP[1] + nz * FILL_LAMP[2]),
    );
    const red = Math.min(255, PART_COLOUR[0] * light),
      green = Math.min(255, PART_COLOUR[1] * light),
      blue = Math.min(255, PART_COLOUR[2] * light);

    const x0 = (ax * SIDEWAYS[0] + ay * SIDEWAYS[1] + az * SIDEWAYS[2]) * scale + offsetX;
    const y0 = offsetY - (ax * UPWARD[0] + ay * UPWARD[1] + az * UPWARD[2]) * scale;
    const z0 = ax * TOWARD_CAMERA[0] + ay * TOWARD_CAMERA[1] + az * TOWARD_CAMERA[2];
    const x1 = (bx * SIDEWAYS[0] + by * SIDEWAYS[1] + bz * SIDEWAYS[2]) * scale + offsetX;
    const y1 = offsetY - (bx * UPWARD[0] + by * UPWARD[1] + bz * UPWARD[2]) * scale;
    const z1 = bx * TOWARD_CAMERA[0] + by * TOWARD_CAMERA[1] + bz * TOWARD_CAMERA[2];
    const x2 = (cx * SIDEWAYS[0] + cy * SIDEWAYS[1] + cz * SIDEWAYS[2]) * scale + offsetX;
    const y2 = offsetY - (cx * UPWARD[0] + cy * UPWARD[1] + cz * UPWARD[2]) * scale;
    const z2 = cx * TOWARD_CAMERA[0] + cy * TOWARD_CAMERA[1] + cz * TOWARD_CAMERA[2];

    const left = Math.max(0, Math.floor(Math.min(x0, x1, x2))),
      right = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)));
    const top = Math.max(0, Math.floor(Math.min(y0, y1, y2))),
      bottom = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (left > right || top > bottom) continue;

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (area === 0) {
      const px = Math.min(width - 1, Math.max(0, Math.round((x0 + x1 + x2) / 3 - 0.5)));
      const py = Math.min(height - 1, Math.max(0, Math.round((y0 + y1 + y2) / 3 - 0.5)));
      const z = (z0 + z1 + z2) / 3,
        at = py * width + px;
      if (z > depth[at]) {
        depth[at] = z;
        rgba[at * 4] = red;
        rgba[at * 4 + 1] = green;
        rgba[at * 4 + 2] = blue;
        rgba[at * 4 + 3] = 255;
      }
      continue;
    }
    const inverse = 1 / area;
    const step0 = (y1 - y2) * inverse,
      step1 = (y2 - y0) * inverse,
      step2 = (y0 - y1) * inverse;
    let drawn = false;
    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5,
        px = left + 0.5;
      let w0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * inverse;
      let w1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * inverse;
      let w2 = ((x0 - px) * (y1 - py) - (y0 - py) * (x1 - px)) * inverse;
      for (
        let x = left, at = y * width + left;
        x <= right;
        x++, at++, w0 += step0, w1 += step1, w2 += step2
      ) {
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * z0 + w1 * z1 + w2 * z2;
        drawn = true;
        if (z <= depth[at]) continue;
        depth[at] = z;
        rgba[at * 4] = red;
        rgba[at * 4 + 1] = green;
        rgba[at * 4 + 2] = blue;
        rgba[at * 4 + 3] = 255;
      }
    }
    if (!drawn) {
      const px = Math.min(width - 1, Math.max(0, Math.floor((x0 + x1 + x2) / 3)));
      const py = Math.min(height - 1, Math.max(0, Math.floor((y0 + y1 + y2) / 3)));
      const z = (z0 + z1 + z2) / 3,
        at = py * width + px;
      if (z > depth[at]) {
        depth[at] = z;
        rgba[at * 4] = red;
        rgba[at * 4 + 1] = green;
        rgba[at * 4 + 2] = blue;
        rgba[at * 4 + 3] = 255;
      }
    }
  }

  if (!rgba.some((value, index) => index % 4 === 3 && value !== 0))
    throw new MeshError('The model has no surface: a picture cannot be drawn from it.');

  outline(
    depth,
    rgba,
    width,
    height,
    (maxZ - minZ || Math.max(spanX, spanY)) * DEPTH_STEP,
  );
  return { width, height, rgba };
}

function outline(
  depth: Float32Array,
  rgba: Uint8Array,
  width: number,
  height: number,
  step: number,
): void {
  const edge = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0, at = y * width; x < width; x++, at++) {
      const z = depth[at];
      if (z === -Infinity) continue;
      const beside = x + 1 < width ? depth[at + 1] : -Infinity,
        below = y + 1 < height ? depth[at + width] : -Infinity;
      const before = x > 0 ? depth[at - 1] : -Infinity,
        above = y > 0 ? depth[at - width] : -Infinity;
      if (z - beside > step || z - below > step || z - before > step || z - above > step)
        edge[at] = 1;
    }
  }
  for (let at = 0; at < edge.length; at++) {
    if (!edge[at]) continue;
    rgba[at * 4] *= OUTLINE_SHADE;
    rgba[at * 4 + 1] *= OUTLINE_SHADE;
    rgba[at * 4 + 2] *= OUTLINE_SHADE;
  }
}
