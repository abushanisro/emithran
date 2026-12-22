import sharp from 'sharp';

import { runInWorker } from '../heavy-work/heavy-work';
import { RESOURCE_LIMITS } from '../resource-limits';
import { MeshError } from './read-mesh';

export const POSTER_SIZE = { width: 960, height: 720 } as const;
export const THUMBNAIL_SIZE = { width: 240, height: 180 } as const;
const OVERSAMPLE = 2;

export interface ModelPicture {
  poster: Buffer;
  thumbnail: string;
  triangles: number;
}

export async function drawModelPicture(
  name: string,
  bytes: Uint8Array,
): Promise<ModelPicture> {
  const width = POSTER_SIZE.width * OVERSAMPLE,
    height = POSTER_SIZE.height * OVERSAMPLE;
  const result = await runInWorker(
    { kind: 'model-picture', name, bytes, width, height },
    RESOURCE_LIMITS.heavyWork,
  );
  if (result.kind !== 'model-picture')
    throw new Error('Heavy-work worker answered a model picture with something else.');
  if (!result.ok) throw new MeshError(result.message);

  const { rgba } = result.picture;
  const drawn = sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), {
    raw: { width, height, channels: 4 },
  });
  const [poster, thumbnail] = await Promise.all([
    drawn
      .clone()
      .resize(POSTER_SIZE.width, POSTER_SIZE.height)
      .webp({ quality: 88, alphaQuality: 95, effort: 4 })
      .toBuffer(),
    drawn
      .clone()
      .resize(THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height)
      .png({ compressionLevel: 9 })
      .toBuffer(),
  ]);
  return {
    poster,
    thumbnail: `data:image/png;base64,${thumbnail.toString('base64')}`,
    triangles: result.triangles,
  };
}
