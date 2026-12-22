import { NextRequest, NextResponse } from 'next/server';

import { requireUserWithinLimit } from '@/lib/server/auth';
import {
  fetchTrustedFile,
  isServableContentType,
  isTrustedStorageUrl,
  limitStream,
  UntrustedUrlError,
} from '@/lib/server/safe-fetch';
import { resolveBomItemFileUrl } from '@/lib/utils/storage-file-url';

const MAX_PROXY_BYTES = Number(process.env.FILE_PROXY_MAX_BYTES ?? 200 * 1024 * 1024);

export async function GET(request: NextRequest) {
  const auth = await requireUserWithinLimit('file-proxy');
  if (!auth.ok) return auth.response;
  try {
    const { searchParams } = new URL(request.url);
    const directUrl = searchParams.get('url');
    const itemId = searchParams.get('itemId');
    const fileType = (searchParams.get('fileType') ?? '2d') as '2d' | '3d';

    let fileUrl: string;

    if (directUrl) {
      if (!isTrustedStorageUrl(directUrl)) {
        return NextResponse.json(
          { error: 'URL must use HTTPS on a trusted storage host without credentials' },
          { status: 400 },
        );
      }
      fileUrl = directUrl;
    } else if (itemId) {
      if (fileType !== '2d' && fileType !== '3d') {
        return NextResponse.json(
          { error: 'fileType must be "2d" or "3d"' },
          { status: 400 },
        );
      }

      const resolved = await resolveBomItemFileUrl(
        itemId,
        fileType,
        `Bearer ${auth.accessToken}`,
      );
      if (!resolved.ok) {
        return NextResponse.json(
          { error: resolved.error, details: resolved.details },
          { status: resolved.status },
        );
      }
      fileUrl = resolved.url;
    } else {
      return NextResponse.json(
        { error: 'Provide either "url" or "itemId" query parameter' },
        { status: 400 },
      );
    }

    let fileRes: Response;
    try {
      fileRes = await fetchTrustedFile(fileUrl, {
        maxRedirects: 0,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EMITHRAN-FileProxy/1.0)' },
      });
    } catch (e) {
      if (e instanceof UntrustedUrlError) {
        return NextResponse.json(
          { error: 'Storage redirects are not allowed' },
          { status: 502 },
        );
      }
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
        console.error('[file-proxy] Storage timed out:', e);
        return NextResponse.json(
          { error: 'Storage did not respond in time' },
          { status: 504 },
        );
      }
      if (e instanceof TypeError) {
        console.error('[file-proxy] Storage unreachable:', e);
        return NextResponse.json({ error: 'Storage is unreachable' }, { status: 502 });
      }
      throw e;
    }

    if (!fileRes.ok) {
      return NextResponse.json(
        { error: `Storage returned ${fileRes.status}: ${fileRes.statusText}` },
        { status: fileRes.status },
      );
    }

    const contentType = fileRes.headers.get('content-type');
    if (!isServableContentType(contentType)) {
      return NextResponse.json(
        { error: 'File type is not allowed through the proxy' },
        { status: 415 },
      );
    }
    const contentLength = fileRes.headers.get('content-length');
    if (contentLength && Number(contentLength) > MAX_PROXY_BYTES) {
      return NextResponse.json({ error: 'File is too large' }, { status: 413 });
    }

    const responseHeaders: Record<string, string> = {
      'Content-Type': contentType as string,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Cache-Control': 'private, max-age=3300',
    };
    if (/^application\/pdf/i.test(contentType as string)) {
      responseHeaders['Content-Security-Policy'] = 'sandbox';
      responseHeaders['Content-Disposition'] = 'inline';
    } else if (!/^image\//i.test(contentType as string)) {
      responseHeaders['Content-Security-Policy'] = "sandbox; default-src 'none'";
    }

    if (contentLength) {
      responseHeaders['Content-Length'] = contentLength;
    }

    return new NextResponse(
      fileRes.body ? limitStream(fileRes.body, MAX_PROXY_BYTES) : null,
      {
        status: 200,
        headers: responseHeaders,
      },
    );
  } catch (error) {
    console.error('[file-proxy] Unexpected error:', error);
    return NextResponse.json(
      {
        error: 'File proxy failed',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    );
  }
}
