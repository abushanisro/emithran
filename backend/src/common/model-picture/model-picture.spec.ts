import sharp from 'sharp';

import { drawMesh, VIEW } from './draw-mesh';
import { drawModelPicture, POSTER_SIZE, THUMBNAIL_SIZE } from './model-picture';
import { MeshError, readMesh } from './read-mesh';

jest.setTimeout(60_000);

type Triangle = [number[], number[], number[]];

function box(x: number, y: number, z: number): Triangle[] {
  const p = (i: number, j: number, k: number) => [i * x, j * y, k * z];
  const quad = (a: number[], b: number[], c: number[], d: number[]): Triangle[] => [
    [a, b, c],
    [a, c, d],
  ];
  return [
    ...quad(p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)),
    ...quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)),
    ...quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)),
    ...quad(p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)),
    ...quad(p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)),
    ...quad(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)),
  ];
}

function binaryStl(triangles: Triangle[]): Buffer {
  const bytes = Buffer.alloc(84 + triangles.length * 50);
  bytes.writeUInt32LE(triangles.length, 80);
  triangles.forEach((triangle, t) => {
    triangle.flat().forEach((value, k) => {
      bytes.writeFloatLE(value, 84 + t * 50 + 12 + k * 4);
    });
  });
  return bytes;
}

const asciiStl = (triangles: Triangle[]): Buffer =>
  Buffer.from(
    [
      'solid part',
      ...triangles.map(
        (t) =>
          `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(' ')}`).join('\n')}\n endloop\nendfacet`,
      ),
      'endsolid part',
    ].join('\n'),
  );

const OBJ_BOX = Buffer.from(
  [
    '# a box',
    'v 0 0 0',
    'v 10 0 0',
    'v 10 20 0',
    'v 0 20 0',
    'v 0 0 30',
    'v 10 0 30',
    'v 10 20 30',
    'v 0 20 30',
    'f 1 2 3 4',
    'f 5/1/1 6/2/1 7/3/1 8/4/1',
    'f 1 2 6 5',
    'f 4 3 7 8',
    'f 1 4 8 5',
    'f -7 -6 -2 -3',
    'f 1 2 99',
  ].join('\n'),
);

const opaque = (picture: { rgba: Uint8Array; width: number }, x: number, y: number) =>
  picture.rgba[(y * picture.width + x) * 4 + 3] === 255;

describe('readMesh', () => {
  const triangles = box(10, 20, 30);

  it('reads a binary STL, an ASCII STL and an OBJ of the same part as the same triangles', () => {
    const binary = readMesh('part.stl', binaryStl(triangles));
    expect(binary).toHaveLength(12 * 9);
    expect(Array.from(readMesh('part.stl', asciiStl(triangles)))).toEqual(
      Array.from(binary),
    );
    expect(readMesh('PART.OBJ', OBJ_BOX)).toHaveLength(12 * 9);
  });

  it('reads a view into a larger buffer (how an upload often arrives)', () => {
    const stl = binaryStl(triangles);
    const padded = Buffer.concat([Buffer.alloc(7), stl, Buffer.alloc(5)]);
    expect(Array.from(readMesh('part.stl', padded.subarray(7, 7 + stl.length)))).toEqual(
      Array.from(readMesh('part.stl', stl)),
    );
  });

  it('refuses a file with no triangles, and a triangle count the bytes do not back up', () => {
    expect(() => readMesh('part.stl', Buffer.from('not a model'))).toThrow(MeshError);
    expect(() => readMesh('part.obj', Buffer.from('v 0 0 0\n'))).toThrow(
      'holds no triangles',
    );
    const lying = binaryStl(triangles);
    lying.writeUInt32LE(4_000_000_000, 80);
    expect(() => readMesh('part.stl', lying)).toThrow(MeshError);
  });
});

describe('drawMesh', () => {
  const corners = readMesh('part.stl', binaryStl(box(10, 20, 30)));

  it('draws the part in the middle of a transparent frame, with a margin', () => {
    const picture = drawMesh(corners, 200, 150);
    expect(picture.rgba).toHaveLength(200 * 150 * 4);
    expect(opaque(picture, 100, 75)).toBe(true);
    for (const [x, y] of [
      [0, 0],
      [199, 0],
      [0, 149],
      [199, 149],
      [100, 2],
      [100, 147],
    ])
      expect(opaque(picture, x, y)).toBe(false);
    const covered =
      picture.rgba.filter((_, i) => i % 4 === 3 && picture.rgba[i] === 255).length /
      (200 * 150);
    expect(covered).toBeGreaterThan(0.2);
    expect(covered).toBeLessThan(0.8);
  });

  it('draws the same picture every time, whichever way the triangles are wound', () => {
    const flipped = Float32Array.from(corners);
    for (let i = 0; i < flipped.length; i += 9)
      for (let k = 0; k < 3; k++)
        [flipped[i + 3 + k], flipped[i + 6 + k]] = [
          flipped[i + 6 + k],
          flipped[i + 3 + k],
        ];
    expect(
      Buffer.from(drawMesh(flipped, 120, 90).rgba).equals(
        Buffer.from(drawMesh(corners, 120, 90).rgba),
      ),
    ).toBe(true);
  });

  it('shades faces that point different ways differently, and never lets a far triangle cover a near one', () => {
    const picture = drawMesh(corners, 200, 150);
    const shades = new Set<number>();
    for (let i = 0; i < picture.rgba.length; i += 4)
      if (picture.rgba[i + 3] === 255) shades.add(picture.rgba[i]);
    expect(shades.size).toBeGreaterThanOrEqual(3);

    const { sideways, upward, towardCamera } = VIEW;
    const square = (size: number, depth: number): number[] =>
      [
        [-size, -size],
        [size, -size],
        [size, size],
        [-size, -size],
        [size, size],
        [-size, size],
      ].flatMap(([u, v]) =>
        [0, 1, 2].map((k) => u * sideways[k] + v * upward[k] + depth * towardCamera[k]),
      );
    const near = square(2, 50),
      far = square(10, 0);
    const nearFirst = drawMesh(Float32Array.from([...near, ...far]), 100, 100),
      farFirst = drawMesh(Float32Array.from([...far, ...near]), 100, 100);
    expect(Buffer.from(nearFirst.rgba).equals(Buffer.from(farFirst.rgba))).toBe(true);
    const alone = drawMesh(Float32Array.from(far), 100, 100);
    expect(Buffer.from(nearFirst.rgba).equals(Buffer.from(alone.rgba))).toBe(false);
  });

  it('refuses a mesh with no size', () => {
    expect(() => drawMesh(new Float32Array(18).fill(3), 100, 100)).toThrow('no size');
    expect(() =>
      drawMesh(
        Float32Array.from([0, 0, 0, NaN, 1, 1, 2, 2, 2, 0, 0, 0, 1, 1, 1, 2, 2, 2]),
        100,
        100,
      ),
    ).toThrow('no surface');
  });

  it('leaves no holes in a mesh finer than the picture', () => {
    const fine: number[] = [];
    for (let i = 0; i < 200; i++)
      for (let j = 0; j < 200; j++)
        fine.push(
          i,
          j,
          0,
          i + 1,
          j,
          0,
          i + 1,
          j + 1,
          0,
          i,
          j,
          0,
          i + 1,
          j + 1,
          0,
          i,
          j + 1,
          0,
        );
    const picture = drawMesh(Float32Array.from(fine), 60, 60);
    let holes = 0;
    for (let y = 22; y < 38; y++)
      for (let x = 22; x < 38; x++) if (!opaque(picture, x, y)) holes++;
    expect(holes).toBe(0);
  });
});

describe('drawModelPicture', () => {
  it('makes a WebP poster and a PNG thumbnail of the stored size, in a worker thread', async () => {
    const picture = await drawModelPicture('part.stl', binaryStl(box(10, 20, 30)));
    expect(picture.triangles).toBe(12);
    const poster = await sharp(picture.poster).metadata();
    expect([poster.format, poster.width, poster.height, poster.hasAlpha]).toEqual([
      'webp',
      POSTER_SIZE.width,
      POSTER_SIZE.height,
      true,
    ]);
    expect(picture.thumbnail.startsWith('data:image/png;base64,')).toBe(true);
    const thumbnail = await sharp(
      Buffer.from(picture.thumbnail.split(',')[1], 'base64'),
    ).metadata();
    expect([
      thumbnail.format,
      thumbnail.width,
      thumbnail.height,
      thumbnail.hasAlpha,
    ]).toEqual(['png', THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height, true]);
    expect(picture.thumbnail.length).toBeLessThan(40_000);
  });

  it('says why a file cannot be drawn', async () => {
    await expect(
      drawModelPicture('part.stl', Buffer.from('solid nothing\nendsolid nothing')),
    ).rejects.toThrow(MeshError);
  });
});
