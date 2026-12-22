import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BATCHES_PER_YEAR, batchSizeFor } from '@/lib/costing/batch-size';

describe('the batch size a cost uses when none is set', () => {
  it('is the yearly quantity over the runs a year, rounded up', () => {
    expect(batchSizeFor(10)).toBe(3);
    expect(batchSizeFor(5000)).toBe(1250);
    expect(batchSizeFor(1)).toBe(1);
  });

  it('is one when no yearly quantity is stated', () => {
    expect(batchSizeFor(null)).toBe(1);
    expect(batchSizeFor(undefined)).toBe(1);
    expect(batchSizeFor(0)).toBe(1);
  });

  it('is the backend rule: the same runs a year, the same batch of one with no quantity', () => {
    const backend = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'backend/src/modules/bom-items/costing/shared/physics/costing-inputs.ts',
      ),
      'utf8',
    );
    expect(Number(/export const BATCHES_PER_YEAR = (\d+);/.exec(backend)?.[1])).toBe(
      BATCHES_PER_YEAR,
    );
    expect(backend).toContain('Math.max(1, Math.ceil(annualVolume / BATCHES_PER_YEAR))');
    expect(/COSTING_INPUT_DEFAULTS = \{\s*batchSize: (\d+),/.exec(backend)?.[1]).toBe(
      '1',
    );
  });
});
