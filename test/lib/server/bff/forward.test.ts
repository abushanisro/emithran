import { describe, expect, it, vi } from 'vitest';

import {
  clientAddressHeaders,
  forwardRequest,
  forwardSecretProblem,
  upstreamUrl,
} from '@/lib/server/bff/forward';

const API = 'http://api.internal:4000/api/v1';

describe('upstreamUrl', () => {
  it('maps the path segments and query onto the API base', () => {
    expect(upstreamUrl(['projects', 'p1', 'boms'], '?page=2&q=a%20b', API)?.href).toBe(
      'http://api.internal:4000/api/v1/projects/p1/boms?page=2&q=a%20b',
    );
  });

  it('re-encodes each segment, so a decoded value stays inside its segment', () => {
    expect(upstreamUrl(['files', 'a b?c#d'], '', API)?.pathname).toBe(
      '/api/v1/files/a%20b%3Fc%23d',
    );
  });

  it.each([
    [['..', 'admin']],
    [['projects', '.']],
    [['projects', '']],
    [['a/b']],
    [['a\\b']],
    [[]],
  ])('refuses %j, which could leave the API path', (path) => {
    expect(upstreamUrl(path, '', API)).toBeNull();
  });
});

function capture(response: Response) {
  const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(response));
  const sent = () => {
    const init = fetcher.mock.calls[0]?.[1] ?? {};
    return { init, headers: new Headers(init.headers) };
  };
  return { fetcher, sent };
}

const browserRequest = (init: { method?: string; body?: string } = {}) =>
  new Request('https://app.example.com/api/v1/projects', {
    ...init,
    headers: {
      cookie: 'appSession=secret',
      authorization: 'Bearer from-the-browser',
      'x-organization-id': 'org-1',
      'x-request-id': 'req-1',
      'x-user-id': 'someone-else',
      'x-ai-chat-id': 'chat-1',
      'x-ai-bom-id': 'bom-1',
      'content-type': 'application/json',
    },
  });

describe('forwardRequest', () => {
  const url = new URL(`${API}/projects`);

  it('sends no Authorization header for the local development bypass (no token), and still only the allow-listed headers', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    await forwardRequest(browserRequest(), url, null, fetcher);
    const headers = new Headers((fetcher.mock.calls[0]![1] as RequestInit).headers);
    expect(headers.has('authorization')).toBe(false);
  });

  it("sends the session's token and only the allow-listed browser headers", async () => {
    const { fetcher, sent } = capture(new Response('{}'));
    await forwardRequest(browserRequest(), url, 'server-token', fetcher);

    const { headers } = sent();
    expect(headers.get('authorization')).toBe('Bearer server-token');
    expect(headers.get('cookie')).toBeNull();
    expect(headers.get('x-user-id')).toBeNull();
    expect(headers.get('x-organization-id')).toBe('org-1');
    expect(headers.get('x-ai-chat-id')).toBe('chat-1');
    expect(headers.get('x-ai-bom-id')).toBe('bom-1');
    expect(headers.get('x-request-id')).toBe('req-1');
    expect(headers.get('content-type')).toBe('application/json');
  });

  it('streams the request body and does not follow redirects', async () => {
    const { fetcher, sent } = capture(new Response('{}'));
    await forwardRequest(
      browserRequest({ method: 'POST', body: '{"name":"x"}' }),
      url,
      't',
      fetcher,
    );

    const { init } = sent();
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(await new Response(init.body).text()).toBe('{"name":"x"}');
  });

  it('returns an upstream redirect as it is', async () => {
    const { fetcher } = capture(
      new Response(null, {
        status: 302,
        headers: { location: 'https://elsewhere.example' },
      }),
    );
    const res = await forwardRequest(browserRequest(), url, 't', fetcher);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://elsewhere.example');
  });

  it('passes an error status and body through, so the client still sees the idle-timeout code', async () => {
    const body = '{"error":{"code":"SESSION_IDLE_TIMEOUT"}}';
    const { fetcher } = capture(new Response(body, { status: 401 }));
    const res = await forwardRequest(browserRequest(), url, 't', fetcher);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe(body);
  });

  it('streams an event stream without waiting for it to end', async () => {
    let push: (chunk: string) => void = () => undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (chunk) => {
          controller.enqueue(new TextEncoder().encode(chunk));
        };
      },
    });
    const { fetcher } = capture(
      new Response(stream, { headers: { 'content-type': 'text/event-stream' } }),
    );
    const res = await forwardRequest(browserRequest(), url, 't', fetcher);

    if (!res.body) throw new Error('expected a streamed body');
    const reader = res.body.getReader();
    push('data: one\n\n');
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: one\n\n');
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    await reader.cancel();
  });

  it('drops upstream cookies and encoding headers that no longer match the decoded body', async () => {
    const { fetcher } = capture(
      new Response('{}', {
        headers: {
          'set-cookie': 'a=b',
          'content-encoding': 'gzip',
          'x-request-id': 'req-1',
        },
      }),
    );
    const res = await forwardRequest(browserRequest(), url, 't', fetcher);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(res.headers.get('x-request-id')).toBe('req-1');
  });

  it('answers 204 without a body', async () => {
    const { fetcher } = capture(new Response(null, { status: 204 }));
    const res = await forwardRequest(
      browserRequest({ method: 'DELETE' }),
      url,
      't',
      fetcher,
    );
    expect(res.status).toBe(204);
  });

  it('refuses a body declared larger than the limit with 413, without calling the API', async () => {
    const { fetcher } = capture(new Response('{}'));
    const req = new Request('https://app.example.com/api/v1/files', {
      method: 'POST',
      body: 'x',
      headers: { 'content-length': '100' },
    });
    const res = await forwardRequest(req, url, 't', fetcher, 10);
    expect(res.status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('answers 413 when a chunked body passes the limit while streaming, instead of sending it truncated', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      await new Response(init?.body).arrayBuffer();
      return new Response('{}');
    });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(new Uint8Array(10));
        controller.close();
      },
    });
    const req = new Request('https://app.example.com/api/v1/files', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    const res = await forwardRequest(req, url, 't', fetcher, 25);
    expect(res.status).toBe(413);
  });
});

describe('the client address forwarded to the API', () => {
  const SECRET = 'a-shared-secret-of-at-least-32-characters';
  const fromCloudflare = (ip: string, extra: Record<string, string> = {}) =>
    new Request('https://app.example.com/api/v1/projects', {
      headers: { 'cf-connecting-ip': ip, ...extra },
    });

  it('signs the Cloudflare address with the secret the API shares (same vector as backend client-ip.spec.ts)', () => {
    expect(
      clientAddressHeaders(fromCloudflare('203.0.113.7'), SECRET, 1_800_000_000),
    ).toEqual({
      'x-emithran-client-ip': '203.0.113.7',
      'x-emithran-client-ip-signature':
        '1800000000.d8520f7e2398d5c93fea926eb6d44339f2b30d7caeabf60e25dfabc5fce79401',
    });
  });

  it('sends nothing without a secret, without an address, or with something that is not an address', () => {
    expect(clientAddressHeaders(fromCloudflare('203.0.113.7'), undefined, 1)).toEqual({});
    expect(
      clientAddressHeaders(new Request('https://app.example.com/'), SECRET, 1),
    ).toEqual({});
    expect(clientAddressHeaders(fromCloudflare('1.2.3.4, 5.6.7.8'), SECRET, 1)).toEqual(
      {},
    );
  });

  it('forwards the signed address, and never a client-supplied one', async () => {
    const { fetcher, sent } = capture(new Response('{}'));
    const req = fromCloudflare('203.0.113.7', {
      'x-emithran-client-ip': '198.51.100.1',
      'x-emithran-client-ip-signature': 'forged',
    });
    await forwardRequest(req, new URL(`${API}/projects`), 't', fetcher, 1024, SECRET);
    const { headers } = sent();
    expect(headers.get('x-emithran-client-ip')).toBe('203.0.113.7');
    expect(headers.get('x-emithran-client-ip-signature')).toMatch(/^\d+\.[0-9a-f]{64}$/);
    expect(headers.get('cf-connecting-ip')).toBeNull();
  });

  it('is required in production', () => {
    expect(forwardSecretProblem({ NODE_ENV: 'production' })).toMatch(
      /BFF_FORWARD_SECRET/,
    );
    expect(
      forwardSecretProblem({ NODE_ENV: 'production', BFF_FORWARD_SECRET: 'short' }),
    ).toMatch(/BFF_FORWARD_SECRET/);
    expect(
      forwardSecretProblem({ NODE_ENV: 'production', BFF_FORWARD_SECRET: SECRET }),
    ).toBeNull();
    expect(forwardSecretProblem({ NODE_ENV: 'development' })).toBeNull();
  });
});
