import { readFileSync } from 'fs';
import { join } from 'path';

describe('BOMItemsController: every route that reads the organization is guarded', () => {
  const source = readFileSync(
    join(__dirname, '..', '..', '..', 'modules', 'bom-items', 'bom-items.controller.ts'),
    'utf8',
  );
  const routes = source
    .split(/\n  }\n/)
    .filter((chunk) => /@(?:Get|Post|Put|Patch|Delete)\(/.test(chunk));

  it('finds the routes it checks', () => {
    expect(routes.length).toBeGreaterThan(10);
    expect(source).not.toMatch(/@UseGuards\(OrganizationContextGuard\)\s*\n@ApiTags/);
    expect(
      routes.filter((r) => r.includes('@CurrentOrganization()')).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it.each(
    routes
      .filter((r) => r.includes('@CurrentOrganization()'))
      .map((r) => [/async (\w+)\(/.exec(r)?.[1] ?? '?', r]),
  )('%s has @UseGuards(OrganizationContextGuard)', (_name, route) => {
    const header = route.slice(0, route.indexOf('async '));
    expect(header).toContain('@UseGuards(OrganizationContextGuard)');
  });
});
