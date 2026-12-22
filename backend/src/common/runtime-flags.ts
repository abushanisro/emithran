type Env = Record<string, string | undefined>;

export function apiDocsEnabled(env: Env): boolean {
  if (env.NODE_ENV === 'production') return env.ENABLE_API_DOCS === 'true';
  return env.ENABLE_API_DOCS !== 'false';
}

export function dotenvOverride(env: Env): boolean {
  return env.NODE_ENV !== 'production' && (env.APP_ENV ?? 'local') === 'local';
}
