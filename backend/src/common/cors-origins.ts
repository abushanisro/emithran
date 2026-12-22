export interface CorsSettings {
  nodeEnv?: string;
  corsOrigin?: string;
}

const LOCAL_FRONTENDS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

export function isAllowedCorsOrigin(
  requestOrigin: string | undefined,
  settings: CorsSettings,
): boolean {
  if (!requestOrigin) return true;

  const allowed = [
    settings.corsOrigin,
    ...(settings.nodeEnv === 'production' ? [] : LOCAL_FRONTENDS),
  ].filter((origin): origin is string => Boolean(origin));

  return (
    allowed.includes(requestOrigin) ||
    /^https:\/\/mithran(-[a-z0-9]+)?\.vercel\.app$/.test(requestOrigin) ||
    /^https:\/\/([a-z0-9-]+\.)?emithran\.com$/.test(requestOrigin)
  );
}
