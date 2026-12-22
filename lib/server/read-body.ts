import { NextResponse } from 'next/server';

import { MAX_REQUEST_BODY_BYTES } from '@/lib/server/body-limits';

export type BodyResult<T> =
  { ok: true; value: T } | { ok: false; response: NextResponse };

const tooLarge = (maxBytes: number): BodyResult<never> => ({
  ok: false,
  response: NextResponse.json(
    { error: 'Request body too large', maxBytes },
    { status: 413 },
  ),
});
const invalid = (error: string): BodyResult<never> => ({
  ok: false,
  response: NextResponse.json({ error }, { status: 400 }),
});

export async function readBodyBytes(
  req: Request,
  maxBytes: number,
): Promise<BodyResult<Uint8Array<ArrayBuffer>>> {
  const limit = Math.min(maxBytes, MAX_REQUEST_BODY_BYTES);
  const declared = req.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit))
    return tooLarge(limit);
  if (!req.body) return { ok: true, value: new Uint8Array(new ArrayBuffer(0)) };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return tooLarge(limit);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, value: body };
}

export async function readJsonBody<T = unknown>(
  req: Request,
  maxBytes: number,
): Promise<BodyResult<T>> {
  const bytes = await readBodyBytes(req, maxBytes);
  if (!bytes.ok) return bytes;
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes.value)) as T };
  } catch {
    return invalid('Request body must be JSON');
  }
}

export async function readFormDataBody(
  req: Request,
  maxBytes: number,
): Promise<BodyResult<FormData>> {
  const bytes = await readBodyBytes(req, maxBytes);
  if (!bytes.ok) return bytes;
  try {
    const form = await new Response(bytes.value, {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
    return { ok: true, value: form };
  } catch {
    return invalid('Request body must be form data');
  }
}
