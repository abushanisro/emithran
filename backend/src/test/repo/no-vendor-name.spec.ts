import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';

const NAME = new RegExp('a' + 'Priori', 'i');
const ROOT = join(__dirname, '..', '..', '..', '..');

const KNOWN = new Set([
  'backend/migrations/956_sand_casting_calculators.sql',
  'backend/src/modules/bom-items/costing/casting/sand/calculators/sand-casting-calculators.json',
]);

describe('the licensed source is not named in the repository', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);

  it('no tracked file name contains it', () => {
    expect(files.filter((f) => NAME.test(f))).toEqual([]);
  });

  it('no tracked text file contains it, except the two known files', () => {
    const hits = files.filter((f) => {
      if (/\.(png|jpg|jpeg|gif|ico|woff2?|zip|xlsx|docx|pdf|lock)$/i.test(f))
        return false;
      try {
        return NAME.test(readFileSync(join(ROOT, f), 'utf8'));
      } catch {
        return false;
      }
    });
    expect(hits.filter((f) => !KNOWN.has(f))).toEqual([]);
  });
});
