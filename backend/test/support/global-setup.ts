import * as fs from 'fs';
import * as path from 'path';
import { parseEnv } from 'util';

import { assertNotProduction } from '../../src/common/environment-guard';

export default function globalSetup(): void {
  const rootFile = path.resolve(__dirname, '../../../.env');
  const rootEnv = fs.existsSync(rootFile)
    ? parseEnv(fs.readFileSync(rootFile, 'utf8'))
    : {};
  assertNotProduction({ ...rootEnv, ...process.env });
}
