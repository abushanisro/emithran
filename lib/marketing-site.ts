export const MARKETING_SITE_URL = (
  process.env.NEXT_PUBLIC_MARKETING_URL ?? 'https://www.emithran.com'
).replace(/\/+$/, '');

export function marketingUrl(path: string): string {
  return `${MARKETING_SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export const REQUEST_DEMO_URL = marketingUrl('/request-demo');
