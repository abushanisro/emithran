import { createHash } from 'crypto';

export interface MigrationFile {
  name: string;
  checksum: string;
}

export interface AppliedMigration {
  name: string;
  checksum: string;
}

export interface Baseline {
  upToNumber: number;
  alsoIncluded: string[];
}

export interface MigrationPlan {
  pending: MigrationFile[];
  problems: string[];
  warnings: string[];
}

const MIGRATION_NAME = /^(\d{3,})[a-z]?_.+\.sql$/;

export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql).digest('hex');
}

export function migrationNumber(name: string): number | null {
  const match = MIGRATION_NAME.exec(name);
  return match ? Number(match[1]) : null;
}

function byOrder(a: string, b: string): number {
  return (migrationNumber(a) ?? 0) - (migrationNumber(b) ?? 0) || a.localeCompare(b);
}

function inBaseline(name: string, baseline: Baseline): boolean {
  const number = migrationNumber(name);
  return (
    number !== null &&
    (number <= baseline.upToNumber || baseline.alsoIncluded.includes(name))
  );
}

export function planMigrations(
  files: MigrationFile[],
  applied: AppliedMigration[],
  baseline: Baseline,
): MigrationPlan {
  const problems: string[] = [];
  const warnings: string[] = [];
  const tracked = files.filter(
    (f) => migrationNumber(f.name) !== null && !inBaseline(f.name, baseline),
  );
  const appliedByName = new Map(applied.map((a) => [a.name, a]));

  for (const file of tracked) {
    const done = appliedByName.get(file.name);
    if (done && done.checksum !== file.checksum)
      problems.push(
        `${file.name} was changed after it was applied; add a new migration instead of editing it`,
      );
  }
  for (const done of applied) {
    if (!files.some((f) => f.name === done.name))
      warnings.push(
        `${done.name} was applied but its file is no longer in the migrations folder`,
      );
  }

  const pending = tracked
    .filter((f) => !appliedByName.has(f.name))
    .sort((a, b) => byOrder(a.name, b.name));
  const lastApplied = applied
    .map((a) => a.name)
    .sort(byOrder)
    .pop();
  if (lastApplied) {
    for (const file of pending) {
      if (byOrder(file.name, lastApplied) < 0)
        problems.push(
          `${file.name} sorts before ${lastApplied}, which is already applied; give it a higher number`,
        );
    }
  }
  return { pending, problems, warnings };
}

export interface Target {
  env: string;
  appEnv: string | undefined;
  databaseUrl: string | undefined;
  confirm: boolean;
  dryRun: boolean;
}

export function targetProblems(t: Target): string[] {
  const problems: string[] = [];
  if (!['local', 'stage', 'prd'].includes(t.env))
    problems.push(`--env must be local, stage or prd (got "${t.env}")`);
  if (!t.databaseUrl) problems.push('MIGRATE_DATABASE_URL is not set');
  if (t.env !== 'local' && t.appEnv !== t.env)
    problems.push(
      `the env file says APP_ENV=${t.appEnv ?? '(unset)'} but --env is ${t.env}`,
    );
  if (t.env === 'prd' && !t.dryRun && !t.confirm)
    problems.push('production needs --confirm (or use --dry-run to see the plan)');
  return problems;
}

export function trackingTableProblem(columns: string[]): string | null {
  if (columns.length === 0 || (columns.includes('name') && columns.includes('checksum')))
    return null;
  return (
    `public.schema_migrations exists but was not made by this runner (columns: ${[...columns].sort().join(', ')}). This database ` +
    'has not been moved to the new stack: build the target from a baseline (docs/CUTOVER_AUTH0_POSTGRES.md, section 1) instead of migrating it in place.'
  );
}
