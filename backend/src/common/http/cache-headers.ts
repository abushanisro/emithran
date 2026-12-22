import { createHash } from 'node:crypto';
import type { Response } from 'express';

export function applyCacheHeaders(
  method: string,
  response: Response,
  body: unknown,
): void {
  if (response.headersSent) return;
  const readOnly = method === 'GET' || method === 'HEAD';
  if (response.getHeader('Cache-Control') === undefined)
    response.setHeader('Cache-Control', readOnly ? 'private, no-cache' : 'no-store');
  if (readOnly && body !== undefined && response.getHeader('ETag') === undefined) {
    response.setHeader(
      'ETag',
      `W/"${createHash('sha1').update(JSON.stringify(body)).digest('base64url')}"`,
    );
  }
}
