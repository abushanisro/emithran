import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const FORWARDED_CLIENT_IP_HEADER = 'x-emithran-client-ip';
export const FORWARDED_CLIENT_IP_SIGNATURE_HEADER = 'x-emithran-client-ip-signature';
export const FORWARD_SIGNATURE_MAX_AGE_SECONDS = 60;

interface RequestLike {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

export interface ClientIpSettings {
  trustCloudflareHeaders: boolean;
  bffForwardSecret?: string;
  nowSeconds?: () => number;
}

export function clientIpSettings(
  env: Record<string, string | undefined> = process.env,
): ClientIpSettings {
  const secret = env.BFF_FORWARD_SECRET;
  return {
    trustCloudflareHeaders: env.TRUST_CLOUDFLARE_HEADERS === 'true',
    bffForwardSecret: secret === '' ? undefined : secret,
  };
}

export function signForwardedClientIp(
  secret: string,
  ip: string,
  nowSeconds: number,
): string {
  return `${nowSeconds}.${createHmac('sha256', secret).update(`${nowSeconds}.${ip}`).digest('hex')}`;
}

const single = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value)?.trim();

function verifiedForwardedIp(
  request: RequestLike,
  secret: string,
  nowSeconds: number,
): string | undefined {
  const ip = single(request.headers?.[FORWARDED_CLIENT_IP_HEADER]);
  const signature = single(request.headers?.[FORWARDED_CLIENT_IP_SIGNATURE_HEADER]);
  if (!ip || !signature || isIP(ip) === 0) return undefined;
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(signature);
  if (!match) return undefined;
  const signedAt = Number(match[1]);
  if (Math.abs(nowSeconds - signedAt) > FORWARD_SIGNATURE_MAX_AGE_SECONDS)
    return undefined;
  const expected = Buffer.from(
    signForwardedClientIp(secret, ip, signedAt).split('.')[1],
    'hex',
  );
  return timingSafeEqual(expected, Buffer.from(match[2], 'hex')) ? ip : undefined;
}

export function clientIp(
  request: RequestLike,
  settings: ClientIpSettings = clientIpSettings(),
): string {
  if (settings.bffForwardSecret) {
    const now = settings.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
    const forwarded = verifiedForwardedIp(request, settings.bffForwardSecret, now);
    if (forwarded) return forwarded;
  }
  if (settings.trustCloudflareHeaders) {
    const value = single(request.headers?.['cf-connecting-ip']);
    if (value && isIP(value) !== 0) return value;
  }
  return request.ip ?? request.socket?.remoteAddress ?? 'unknown';
}

export function trustProxySetting(raw: string | undefined): number | string[] {
  const value = (raw ?? '').trim();
  if (value === '') return 0;
  if (/^\d+$/.test(value)) return Number(value);
  const entries = value.split(',').map((s) => s.trim());
  const valid = (entry: string) => {
    const parts = entry.split('/');
    const version = isIP(parts[0]);
    if (parts.length > 2 || version === 0) return false;
    if (parts.length === 1) return true;
    return /^\d{1,3}$/.test(parts[1]) && Number(parts[1]) <= (version === 4 ? 32 : 128);
  };
  if (entries.every(valid)) return entries;
  throw new Error(
    `CONFIGURATION ERROR: TRUST_PROXY=${value} must be a hop count or a list of proxy addresses/subnets, never "true".`,
  );
}
