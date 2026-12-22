type Env = Record<string, string | undefined>;

export function productionReason(env: Env): string | null {
  if (env.APP_ENV === 'prd') return 'APP_ENV is "prd"';
  return null;
}

export function assertNotProduction(env: Env): void {
  const reason = productionReason(env);
  if (reason) {
    throw new Error(
      `Refusing to run the data-creating e2e suites: ${reason}. They create and delete real rows and files. ` +
        'Point them at local or stage (APP_ENV=local|stage).',
    );
  }
}
