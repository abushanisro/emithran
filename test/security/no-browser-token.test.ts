import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ALLOWED: Record<string, string> = {};

const TOKEN_PATTERNS = [
  /\.getAccessToken\(/,
  /\.getAuthToken\(/,
  /localStorage\.getItem\(\s*['"](?:token|accessToken)['"]\s*\)/,
  /[?&]token=/,
  /\baccess_token\b/,
];

const ROOTS = ['app', 'components', 'hooks', 'lib'];
const NOT_BROWSER_CODE = [
  /^app\/api\//,
  /^lib\/server\//,
  /^lib\/auth0\.ts$/,
  /^lib\/supabase\/server\.ts$/,
];

function browserFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (rel: string) => {
    for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = path.posix.join(rel, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) visit(child);
      } else if (
        /\.(ts|tsx)$/.test(entry.name) &&
        !NOT_BROWSER_CODE.some((re) => re.test(child))
      ) {
        out.push(child);
      }
    }
  };
  ROOTS.forEach(visit);
  return out.sort();
}

describe('no access token in browser code', () => {
  const repo = path.resolve(import.meta.dirname, '../..');
  const offenders = browserFiles(repo).filter((file) => {
    const source = readFileSync(path.join(repo, file), 'utf8');
    return TOKEN_PATTERNS.some((re) => re.test(source));
  });

  it('only the listed modules touch a token', () => {
    expect(offenders.filter((file) => !(file in ALLOWED))).toEqual([]);
  });

  it('every listed module still does, so the list can only shrink', () => {
    expect(Object.keys(ALLOWED).filter((file) => !offenders.includes(file))).toEqual([]);
  });
});
