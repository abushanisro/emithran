import { PayloadTooLargeException } from '@nestjs/common';

import { RESOURCE_LIMITS } from '../resource-limits';

import type { Request } from 'express';
import type { StorageEngine } from 'multer';

const ENVELOPE_SLACK_BYTES = 1024 * 1024;

const tooLarge = (maxTotalBytes: number) =>
  new PayloadTooLargeException(
    `The files together are larger than the ${Math.floor(maxTotalBytes / (1024 * 1024))} MB one request may carry. Send fewer files at a time, or put them in a .zip.`,
  );

export function cappedMemoryStorage(
  maxTotalBytes: number = RESOURCE_LIMITS.multipartTotalBytes,
): StorageEngine {
  const received = new WeakMap<object, number>();
  return {
    _handleFile(req: Request, file, callback) {
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxTotalBytes + ENVELOPE_SLACK_BYTES) {
        callback(tooLarge(maxTotalBytes));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let finished = false;
      const finish = (error: Error | null) => {
        if (finished) return;
        finished = true;
        if (error) {
          chunks.length = 0;
          file.stream.resume();
          callback(error);
        } else {
          const buffer = Buffer.concat(chunks, size);
          callback(null, { buffer, size });
        }
      };
      file.stream.on('data', (chunk: Buffer) => {
        if (finished) return;
        size += chunk.length;
        const total = (received.get(req) ?? 0) + chunk.length;
        received.set(req, total);
        if (total > maxTotalBytes) finish(tooLarge(maxTotalBytes));
        else chunks.push(chunk);
      });
      file.stream.once('end', () => {
        finish(null);
      });
      file.stream.once('error', (error: Error) => {
        finish(error);
      });
    },
    _removeFile(_req, file, callback) {
      delete (file as { buffer?: Buffer }).buffer;
      callback(null);
    },
  };
}
