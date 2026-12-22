export function isDevAuthBypass(
  nodeEnv: string | undefined,
  flag: string | undefined,
): boolean {
  return nodeEnv !== 'production' && flag === 'true';
}

export const devAuthBypassEnabled = (): boolean =>
  isDevAuthBypass(process.env.NODE_ENV, process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS);
