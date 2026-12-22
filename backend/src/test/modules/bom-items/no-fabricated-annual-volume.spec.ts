import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..', '..', '..');
const executable = (p: string) =>
  readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');

describe('no code path manufactures an annual volume', () => {
  it('does not give a created assembly a volume nobody stated', () => {
    const src = executable(join(root, 'modules', 'bom-items', 'bom-items.controller.ts'));
    expect(src).not.toMatch(/annualVolume:\s*1000/);
  });

  it('keeps annual volume out of COSTING_INPUT_DEFAULTS', () => {
    const src = executable(
      join(
        root,
        'modules',
        'bom-items',
        'costing',
        'shared',
        'physics',
        'costing-inputs.ts',
      ),
    );
    const block = src.slice(
      src.indexOf('COSTING_INPUT_DEFAULTS'),
      src.indexOf('} as const'),
    );
    expect(block).not.toContain('annualVolume');
  });

  it('applies the quarterly-release rule only to a real volume', () => {
    const src = readFileSync(
      join(
        root,
        'modules',
        'bom-items',
        'costing',
        'shared',
        'physics',
        'costing-inputs.ts',
      ),
      'utf8',
    );
    expect(src).toMatch(/annualVolume !== null[\s\S]{0,120}BATCHES_PER_YEAR/);
  });
});
