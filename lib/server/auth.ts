import { NextResponse } from 'next/server';

import { SESSION_IDLE_TIMEOUT_CODE } from '@/lib/auth/session-idle/policy';
import { getAuth0 } from '@/lib/auth0';
import { resolveAuth0Caller } from '@/lib/server/auth0-caller';
import { checkRateLimit } from '@/lib/server/rate-limit';

export type AuthResult =
  | { ok: true; userId: string; accessToken: string }
  | { ok: false; response: NextResponse };

const refuse = (error: string, status: number, code?: string): AuthResult => ({
  ok: false,
  response: NextResponse.json({ error, ...(code && { code }) }, { status }),
});

export async function requireUser(): Promise<AuthResult> {
  let accessToken: string;
  try {
    accessToken = (await getAuth0().getAccessToken()).token;
  } catch {
    return refuse('Authentication required', 401);
  }
  const caller = await resolveAuth0Caller(accessToken);
  switch (caller.status) {
    case 'ok':
      return { ok: true, userId: caller.userId, accessToken };
    case 'idle':
      return refuse('Authentication required', 401, SESSION_IDLE_TIMEOUT_CODE);
    case 'forbidden':
      return refuse('Access denied', 403);
    case 'unavailable':
      return refuse('Session check unavailable', 503);
    default:
      return refuse('Authentication required', 401);
  }
}

export async function sessionAccessToken(): Promise<string | null> {
  try {
    return (await getAuth0().getAccessToken()).token;
  } catch {
    return null;
  }
}

function perMinute(setting: string | undefined, fallback: number): number {
  const value = Number(setting);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const ROUTE_LIMIT_PER_MINUTE = perMinute(process.env.OWN_ROUTE_LIMIT_PER_MINUTE, 100);
const AI_LIMIT_PER_MINUTE = perMinute(process.env.AI_ROUTE_LIMIT_PER_MINUTE, 20);

export async function requireUserWithinLimit(
  route: string,
  limitPerMinute: number = ROUTE_LIMIT_PER_MINUTE,
): Promise<AuthResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const limit = checkRateLimit(`${route}:${auth.userId}`, limitPerMinute, 60_000);
  if (!limit.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      ),
    };
  }
  return auth;
}

export function requireUserForAi(route: string): Promise<AuthResult> {
  return requireUserWithinLimit(route, AI_LIMIT_PER_MINUTE);
}
