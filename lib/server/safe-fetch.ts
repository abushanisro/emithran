function configuredHosts(): string[] {
  const hosts: string[] = [];
  for (const h of (process.env.TRUSTED_STORAGE_HOSTS ?? '').split(','))
    if (h.trim()) hosts.push(h.trim().toLowerCase());
  return hosts;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const MAX_PATH_CHARS = 2048;
const MAX_QUERY_CHARS = 4096;
const UNSAFE_PATH_ESCAPE = /%(2f|5c|[01][0-9a-f]|7f)/i;

export function isSafeStoragePath(pathname: string): boolean {
  if (
    !pathname.startsWith('/') ||
    pathname.length > MAX_PATH_CHARS ||
    UNSAFE_PATH_ESCAPE.test(pathname)
  )
    return false;
  return pathname.split('/').every((segment) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    return decoded !== '.' && decoded !== '..';
  });
}

export function trustedStorageUrl(
  raw: string,
  hosts: readonly string[] = configuredHosts(),
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const trusted = hosts.find((h) => h === url.host.toLowerCase());
  if (!trusted) return null;
  const local =
    nodeEnv !== 'production' && (IPV4.test(url.hostname) || url.hostname === 'localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (!isSafeStoragePath(url.pathname) || url.search.length > MAX_QUERY_CHARS)
    return null;
  const target = new URL(`${url.protocol === 'http:' ? 'http' : 'https'}://${trusted}`);
  target.pathname = url.pathname;
  target.search = url.search;
  return target.href;
}

export function isTrustedStorageUrl(
  raw: string,
  hosts: readonly string[] = configuredHosts(),
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  return trustedStorageUrl(raw, hosts, nodeEnv) !== null;
}

export class UntrustedUrlError extends Error {}
export class PayloadTooLargeError extends Error {}

export async function fetchTrustedFile(
  rawUrl: string,
  opts: {
    timeoutMs?: number;
    maxRedirects?: number;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  const { timeoutMs = 30_000, maxRedirects = 3, headers } = opts;
  const first = trustedStorageUrl(rawUrl);
  if (!first) throw new UntrustedUrlError('URL is not on the trusted storage host');
  const origin = new URL(first).origin;
  let url = first;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      ...(headers ? { headers } : {}),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new UntrustedUrlError('Redirect without a location');
      const next = trustedStorageUrl(new URL(location, url).toString());
      if (!next || new URL(next).origin !== origin)
        throw new UntrustedUrlError('Redirect leaves the storage host');
      url = next;
      continue;
    }
    return res;
  }
  throw new UntrustedUrlError('Too many redirects');
}

export async function readLimited(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > maxBytes)
    throw new PayloadTooLargeError(`File is larger than ${maxBytes} bytes`);
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PayloadTooLargeError(`File is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function limitStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  let total = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          controller.error(new PayloadTooLargeError('File exceeds the size limit'));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

const SERVABLE =
  /^(application\/pdf|application\/octet-stream|application\/step|application\/sla|application\/vnd\.ms-pki\.stl|text\/plain|model\/[\w.+-]+|image\/(png|jpe?g|gif|webp))(;|$)/i;
export function isServableContentType(contentType: string | null): boolean {
  return !!contentType && SERVABLE.test(contentType.trim());
}
