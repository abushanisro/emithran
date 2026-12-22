import { NextResponse } from 'next/server';

import { getAuth0 } from '@/lib/auth0';
import { disabledModuleOfPath } from '@/lib/features/modules';

import type { NextRequest } from 'next/server';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const startTime = Date.now();

  if (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/robots') ||
    pathname.startsWith('/sitemap') ||
    pathname.match(/\.(js|css|png|jpg|jpeg|gif|svg|ico|woff|woff2)$/)
  ) {
    return NextResponse.next();
  }

  if (disabledModuleOfPath(pathname)) return new NextResponse(null, { status: 404 });

  if (pathname === '/auth/logout' && !(await getAuth0().getSession(request))) {
    return NextResponse.redirect(
      new URL('/auth', process.env.APP_BASE_URL ?? request.url),
    );
  }

  const authResponse = await getAuth0().middleware(request);
  if (pathname.startsWith('/auth/') && !pathname.startsWith('/auth/callback/'))
    return authResponse;

  const nonce = createNonce();
  const csp = contentSecurityPolicy(nonce);
  const response = withRenderHeaders(authResponse, request, nonce, csp);
  addSecurityHeaders(response, request, csp);
  addMonitoringHeaders(response, request, startTime);
  return response;
}

function createNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

function withRenderHeaders(
  authResponse: NextResponse,
  request: NextRequest,
  nonce: string,
  csp: string,
): NextResponse {
  if (authResponse.headers.get('x-middleware-next') !== '1') return authResponse;
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  authResponse.headers.forEach((value, name) => {
    if (
      name === 'set-cookie' ||
      name === 'x-middleware-next' ||
      name === 'x-middleware-override-headers' ||
      name.startsWith('x-middleware-request-')
    )
      return;
    response.headers.set(name, value);
  });
  for (const cookie of authResponse.headers.getSetCookie())
    response.headers.append('set-cookie', cookie);
  return response;
}

function fileStoreSources(isProduction: boolean): string {
  return (process.env.TRUSTED_STORAGE_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean)
    .map((host) =>
      isProduction
        ? `https://${host}`
        : /:\d+$/.test(host)
          ? `http://${host} https://${host}`
          : `http://${host}:* https://${host}`,
    )
    .join(' ');
}

function contentSecurityPolicy(nonce: string): string {
  const isProduction = process.env.NODE_ENV === 'production';

  const fileStore = fileStoreSources(isProduction);
  return isProduction
    ? [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self' 'unsafe-inline' data: blob:",
        "img-src 'self' data: blob: https:",
        `connect-src 'self' ${fileStore}`.trim(),
        "object-src 'self' blob: data:",
        "frame-src 'self' blob: data:",
        "media-src 'self' data: blob: https:",
        "child-src 'self' blob: data:",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
      ].join('; ')
    : [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        `img-src 'self' data: blob: https: ${fileStore}`.trim(),
        `connect-src 'self' ws://localhost:* http://localhost:* http://localhost:4000 http://localhost:5055 ${fileStore}`.trim(),
        "font-src 'self' 'unsafe-inline' data: blob:",
        "object-src 'self' blob: data:",
        "frame-src 'self' blob: data:",
        "media-src 'self' data: blob: https:",
        "child-src 'self' blob: data:",
        "frame-ancestors 'self'",
      ].join('; ');
}

function addSecurityHeaders(response: NextResponse, request: NextRequest, csp: string) {
  const isProduction = process.env.NODE_ENV === 'production';

  response.headers.set('Content-Security-Policy', csp);

  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-DNS-Prefetch-Control', 'on');

  const isQCRoute = request.nextUrl.pathname.includes('/quality-control');
  const permissionsPolicy = isQCRoute
    ? 'camera=(), microphone=(), geolocation=(), fullscreen=(self), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=(), clipboard-read=(self), clipboard-write=(self)'
    : 'camera=(), microphone=(), geolocation=(), fullscreen=(self), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()';

  response.headers.set('Permissions-Policy', permissionsPolicy);

  response.headers.delete('X-Powered-By');
  response.headers.set('Server', '');

  if (isQCRoute) {
    response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  }

  if (isProduction) {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains; preload',
    );
  }

  response.headers.set('Cache-Control', 'private, no-cache, no-store, must-revalidate');
}

function addMonitoringHeaders(
  response: NextResponse,
  request: NextRequest,
  startTime: number,
) {
  const requestId = crypto.randomUUID();
  response.headers.set('X-Request-ID', requestId);

  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';
  response.headers.set('X-Client-IP', clientIp);

  response.headers.set('X-Response-Time', (Date.now() - startTime).toString());
}

export const config = {
  matcher: [
    {
      source:
        '/((?!_next/static|_next/image|favicon.ico|favicon.svg|.*\\.(?:jpg|jpeg|gif|png|svg|ico|webp|woff2|woff)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
