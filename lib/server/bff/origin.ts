const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isAllowedOrigin(req: Request, appOrigin: string): boolean {
  if (SAFE_METHODS.has(req.method)) return true;
  const origin = req.headers.get('origin');
  return origin !== null && origin === new URL(appOrigin).origin;
}

export function refuseCrossOrigin(req: Request): Response | null {
  const appUrl = process.env.APP_BASE_URL;
  if (!appUrl)
    return Response.json({ error: 'APP_BASE_URL must be set' }, { status: 500 });
  return isAllowedOrigin(req, appUrl)
    ? null
    : Response.json({ error: 'Request origin not allowed' }, { status: 403 });
}
