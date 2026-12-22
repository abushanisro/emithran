import { NextResponse, type NextRequest } from 'next/server';

import { devAuthBypassEnabled } from '@/lib/auth/dev-bypass';
import { sessionAccessToken } from '@/lib/server/auth';
import {
  forwardRequest,
  forwardSecretProblem,
  upstreamUrl,
} from '@/lib/server/bff/forward';
import { isAllowedOrigin } from '@/lib/server/bff/origin';

const refuse = (status: number, code: string, message: string) =>
  NextResponse.json({ success: false, error: { code, message } }, { status });

async function handle(
  req: NextRequest,
  ctx: RouteContext<'/api/v1/[...path]'>,
): Promise<Response> {
  const appUrl = process.env.APP_BASE_URL;
  const apiBase = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL;
  if (!appUrl || !apiBase)
    return refuse(500, 'BFF_NOT_CONFIGURED', 'APP_BASE_URL and API_URL must be set');
  const secretProblem = forwardSecretProblem();
  if (secretProblem) return refuse(500, 'BFF_NOT_CONFIGURED', secretProblem);

  if (!isAllowedOrigin(req, appUrl))
    return refuse(403, 'ORIGIN_NOT_ALLOWED', 'Request origin not allowed');

  const url = upstreamUrl((await ctx.params).path, req.nextUrl.search, apiBase);
  if (!url) return refuse(400, 'INVALID_PATH', 'Invalid API path');

  const token = await sessionAccessToken();
  if (!token && !devAuthBypassEnabled())
    return refuse(401, 'UNAUTHORIZED', 'Authentication required');

  try {
    return await forwardRequest(req, url, token);
  } catch {
    return refuse(502, 'API_UNREACHABLE', 'The API could not be reached');
  }
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
