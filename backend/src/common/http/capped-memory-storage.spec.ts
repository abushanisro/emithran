import { PassThrough } from 'node:stream';

import { PayloadTooLargeException } from '@nestjs/common';

import { cappedMemoryStorage } from './capped-memory-storage';

type Done = (error?: unknown, info?: { buffer: Buffer; size: number }) => void;

function upload(
  storage: ReturnType<typeof cappedMemoryStorage>,
  req: object,
  chunks: Buffer[],
): Promise<{ error?: unknown; info?: { buffer: Buffer; size: number } }> {
  return new Promise((resolve) => {
    const stream = new PassThrough();
    const done: Done = (error, info) => {
      resolve({ error, info });
    };
    storage._handleFile(req as never, { stream } as never, done as never);
    for (const chunk of chunks) stream.write(chunk);
    stream.end();
  });
}

describe('cappedMemoryStorage', () => {
  it('keeps a file under the cap in memory, like multer memoryStorage', async () => {
    const { error, info } = await upload(cappedMemoryStorage(100), { headers: {} }, [
      Buffer.alloc(40, 1),
      Buffer.alloc(10, 2),
    ]);
    expect(error).toBeNull();
    expect(info?.size).toBe(50);
    expect(info?.buffer.length).toBe(50);
  });

  it('counts every file of one request together and answers 413 past the cap', async () => {
    const req = { headers: {} };
    const storage = cappedMemoryStorage(100);
    expect((await upload(storage, req, [Buffer.alloc(60)])).error).toBeNull();
    const second = await upload(storage, req, [Buffer.alloc(60)]);
    expect(second.error).toBeInstanceOf(PayloadTooLargeException);
  });

  it('counts a different request on its own', async () => {
    const storage = cappedMemoryStorage(100);
    expect((await upload(storage, { headers: {} }, [Buffer.alloc(90)])).error).toBeNull();
    expect((await upload(storage, { headers: {} }, [Buffer.alloc(90)])).error).toBeNull();
  });

  it('refuses a declared Content-Length far over the cap before reading', async () => {
    const storage = cappedMemoryStorage(100);
    const callback = jest.fn();
    storage._handleFile(
      { headers: { 'content-length': String(100 + 2 * 1024 * 1024) } } as never,
      { stream: new PassThrough() } as never,
      callback,
    );
    expect(callback.mock.calls[0][0]).toBeInstanceOf(PayloadTooLargeException);
  });

  it('allows a Content-Length that is the cap plus form fields', async () => {
    const { error } = await upload(
      cappedMemoryStorage(100),
      { headers: { 'content-length': '5000' } },
      [Buffer.alloc(100)],
    );
    expect(error).toBeNull();
  });
});
