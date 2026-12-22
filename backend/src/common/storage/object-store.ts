export interface ObjectStore {
  put(
    bucket: string,
    key: string,
    body: Buffer,
    options?: { contentType?: string; upsert?: boolean },
  ): Promise<void>;
  get(bucket: string, key: string): Promise<Buffer | null>;
  remove(bucket: string, keys: string[]): Promise<void>;
  list(bucket: string, prefix: string): Promise<string[]>;
  exists(bucket: string, key: string): Promise<boolean>;
  signedGetUrl(bucket: string, key: string, ttlSeconds: number): Promise<string>;
  ping(signal?: AbortSignal): Promise<void>;
}

export const OBJECT_STORE = Symbol('OBJECT_STORE');

export class ObjectExistsError extends Error {
  constructor(bucket: string, key: string) {
    super(`${bucket}/${key} already exists`);
  }
}
