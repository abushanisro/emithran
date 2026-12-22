import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fetchTrustedFile,
  isSafeStoragePath,
  isServableContentType,
  isTrustedStorageUrl,
  limitStream,
  PayloadTooLargeError,
  readLimited,
  trustedStorageUrl,
  UntrustedUrlError,
} from '@/lib/server/safe-fetch';

const HOSTS = ['abc.supabase.co'];

describe('trustedStorageUrl', () => {
  it('rebuilds the URL from the configured host, keeping only the path and query of the request', () => {
    expect(
      trustedStorageUrl(
        'https://ABC.supabase.co:443/storage/v1/x.pdf?token=t',
        HOSTS,
        'production',
      ),
    ).toBe('https://abc.supabase.co/storage/v1/x.pdf?token=t');
  });

  it('returns null for anything else', () => {
    expect(trustedStorageUrl('https://evil.example/x', HOSTS, 'production')).toBeNull();
    expect(
      trustedStorageUrl('https://abc.supabase.co@evil.example/x', HOSTS, 'production'),
    ).toBeNull();
    expect(trustedStorageUrl('not a url', HOSTS, 'production')).toBeNull();
  });
});

describe('the path and query the request contributes', () => {
  const url = (path: string) => `https://abc.supabase.co${path}`;

  it('keeps an ordinary object path, with its escapes and its query, exactly', () => {
    expect(
      trustedStorageUrl(
        url(
          '/storage/v1/object/sign/bom-files/a%20b/x.stl?token=t&X-Amz-Signature=ab%2Bc',
        ),
        HOSTS,
        'production',
      ),
    ).toBe(
      'https://abc.supabase.co/storage/v1/object/sign/bom-files/a%20b/x.stl?token=t&X-Amz-Signature=ab%2Bc',
    );
  });

  it('refuses an encoded slash or backslash, in either case: the file store may read them as separators', () => {
    for (const p of ['/a%2fb', '/a%2Fb', '/a%5cb', '/a%5Cb'])
      expect(trustedStorageUrl(url(p), HOSTS, 'production')).toBeNull();
  });

  it('refuses an encoded control character or NUL', () => {
    for (const p of ['/a%00b', '/a%0ab', '/a%0Db', '/a%1fb', '/a%7fb'])
      expect(trustedStorageUrl(url(p), HOSTS, 'production')).toBeNull();
  });

  it('a dot segment never survives: literal and encoded ones are collapsed by the URL parser, and what the parser leaves is refused', () => {
    expect(trustedStorageUrl(url('/a/../b/x.pdf'), HOSTS, 'production')).toBe(
      'https://abc.supabase.co/b/x.pdf',
    );
    expect(trustedStorageUrl(url('/a/%2e%2e/b/x.pdf'), HOSTS, 'production')).toBe(
      'https://abc.supabase.co/b/x.pdf',
    );
    expect(isSafeStoragePath('/a/../b')).toBe(false);
    expect(isSafeStoragePath('/a/%2e%2e/b')).toBe(false);
    expect(isSafeStoragePath('/a/./b')).toBe(false);
  });

  it('refuses a path or query beyond the length caps', () => {
    expect(
      trustedStorageUrl(url(`/${'a'.repeat(2100)}`), HOSTS, 'production'),
    ).toBeNull();
    expect(
      trustedStorageUrl(url(`/x?${'q'.repeat(4100)}`), HOSTS, 'production'),
    ).toBeNull();
    expect(
      trustedStorageUrl(
        url(`/${'a'.repeat(2000)}?${'q'.repeat(4000)}`),
        HOSTS,
        'production',
      ),
    ).not.toBeNull();
  });

  it('the host and scheme of the result are the configured ones, whatever the request spelled (case, default port, a look-alike userinfo)', () => {
    expect(trustedStorageUrl('https://ABC.Supabase.CO:443/x', HOSTS, 'production')).toBe(
      'https://abc.supabase.co/x',
    );
    expect(
      new URL(
        String(
          trustedStorageUrl(
            'https://abc.supabase.co\\@evil.example/x',
            HOSTS,
            'production',
          ),
        ),
      ).host,
    ).toBe('abc.supabase.co');
    expect(
      trustedStorageUrl(
        'http://127.0.0.1:54321/storage/x',
        ['127.0.0.1:54321'],
        'development',
      ),
    ).toBe('http://127.0.0.1:54321/storage/x');
  });

  it('is not fooled by the fragment: it is dropped, never sent', () => {
    expect(trustedStorageUrl(url('/x.pdf#//evil.example'), HOSTS, 'production')).toBe(
      'https://abc.supabase.co/x.pdf',
    );
  });
});

describe('isTrustedStorageUrl', () => {
  it('accepts https on exactly the configured storage host', () => {
    expect(
      isTrustedStorageUrl(
        'https://abc.supabase.co/storage/v1/object/sign/x.pdf?token=t',
        HOSTS,
      ),
    ).toBe(true);
    expect(isTrustedStorageUrl('https://abc.supabase.co:443/x', HOSTS)).toBe(true);
  });

  it('refuses subdomains of a trusted host and non-default ports', () => {
    expect(isTrustedStorageUrl('https://files.abc.supabase.co/x', HOSTS)).toBe(false);
    expect(
      isTrustedStorageUrl('https://other-bucket.s3.amazonaws.com/x', [
        's3.amazonaws.com',
      ]),
    ).toBe(false);
    expect(isTrustedStorageUrl('https://abc.supabase.co:8443/x', HOSTS)).toBe(false);
    expect(
      isTrustedStorageUrl('https://abc.supabase.co:8443/x', ['abc.supabase.co:8443']),
    ).toBe(true);
  });

  it('the local file store is trusted only as host:port (.env.example), as its signed links carry port 8333', () => {
    const local = 'http://127.0.0.1:8333/emithran/part.step?X-Amz-Signature=abc';
    expect(isTrustedStorageUrl(local, ['127.0.0.1:8333'], 'development')).toBe(true);
    expect(isTrustedStorageUrl(local, ['127.0.0.1'], 'development')).toBe(false);
    expect(isTrustedStorageUrl(local, ['127.0.0.1:8333'], 'production')).toBe(false);
  });

  it('refuses private, loopback and metadata addresses', () => {
    for (const u of [
      'http://127.0.0.1:4000/',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5/x',
      'https://localhost/x',
      'http://[::1]/x',
    ]) {
      expect(isTrustedStorageUrl(u, HOSTS)).toBe(false);
    }
  });

  it('refuses look-alike hosts, other buckets, credentials and odd schemes', () => {
    for (const u of [
      'https://abc.supabase.co.evil.com/x',
      'https://evilabc.supabase.co/x',
      'https://evil.amazonaws.com/x',
      'https://user:pw@abc.supabase.co/x',
      'ftp://abc.supabase.co/x',
      'file:///etc/passwd',
      'not a url',
      'http://abc.supabase.co/x',
    ]) {
      expect(isTrustedStorageUrl(u, HOSTS)).toBe(false);
    }
  });

  it('allows plain http only for a configured local host outside production', () => {
    expect(
      isTrustedStorageUrl(
        'http://127.0.0.1:54321/storage/x',
        ['127.0.0.1:54321'],
        'development',
      ),
    ).toBe(true);
    expect(
      isTrustedStorageUrl(
        'http://127.0.0.1:54321/storage/x',
        ['127.0.0.1:54321'],
        'production',
      ),
    ).toBe(false);
    expect(
      isTrustedStorageUrl('http://127.0.0.1:54321/storage/x', HOSTS, 'development'),
    ).toBe(false);
    expect(isTrustedStorageUrl('http://abc.supabase.co/x', HOSTS, 'development')).toBe(
      false,
    );
  });
});

describe('fetchTrustedFile redirects', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('TRUSTED_STORAGE_HOSTS', 'files.example.com,other.example.com');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const redirectTo = (location: string) =>
    new Response(null, { status: 302, headers: { Location: location } });

  it('refuses an untrusted URL without fetching', async () => {
    await expect(fetchTrustedFile('https://evil.example/x')).rejects.toBeInstanceOf(
      UntrustedUrlError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('follows a redirect on the same origin', async () => {
    fetchMock
      .mockResolvedValueOnce(redirectTo('/y'))
      .mockResolvedValueOnce(new Response('ok'));
    const res = await fetchTrustedFile('https://files.example.com/x');
    expect(await res.text()).toBe('ok');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://files.example.com/y',
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it.each([
    'https://other.example.com/x',
    'http://files.example.com/x',
    'http://169.254.169.254/latest',
    'https://files.example.com:8443/x',
  ])('refuses a redirect to another origin, even a trusted one: %s', async (location) => {
    fetchMock.mockResolvedValueOnce(redirectTo(location));
    await expect(fetchTrustedFile('https://files.example.com/x')).rejects.toBeInstanceOf(
      UntrustedUrlError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('isServableContentType', () => {
  it('serves documents, images and CAD models', () => {
    for (const t of [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'application/octet-stream',
      'model/stl',
      'text/plain; charset=utf-8',
      'application/sla',
    ]) {
      expect(isServableContentType(t)).toBe(true);
    }
  });

  it('refuses anything a browser would render as a page or script', () => {
    for (const t of [
      'text/html',
      'text/html; charset=utf-8',
      'image/svg+xml',
      'application/xhtml+xml',
      'text/javascript',
      'application/xml',
      '',
      null,
    ]) {
      expect(isServableContentType(t as string | null)).toBe(false);
    }
  });
});

describe('size limits', () => {
  const resOf = (bytes: number, headers: Record<string, string> = {}) =>
    new Response(new Uint8Array(bytes), { headers });

  it('readLimited returns a body within the limit', async () => {
    expect((await readLimited(resOf(100), 1000)).length).toBe(100);
  });

  it('readLimited refuses a declared or actual size over the limit', async () => {
    await expect(
      readLimited(resOf(10, { 'content-length': '5000' }), 1000),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);
    await expect(readLimited(resOf(5000), 1000)).rejects.toBeInstanceOf(
      PayloadTooLargeError,
    );
  });

  it('limitStream passes small bodies and errors on large ones', async () => {
    const ok = await new Response(limitStream(resOf(100).body!, 1000)).arrayBuffer();
    expect(ok.byteLength).toBe(100);
    await expect(
      new Response(limitStream(resOf(5000).body!, 1000)).arrayBuffer(),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
});
