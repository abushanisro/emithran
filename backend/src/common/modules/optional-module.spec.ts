import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { NotFoundException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import {
  BelongsToModule,
  OPTIONAL_MODULES,
  OptionalModuleGuard,
  parseDisabledModules,
  type OptionalModule,
} from './optional-module';

@BelongsToModule('vave')
class VaveController {}
class OtherController {}
const plainRoute = (): void => {
  /* a route with no mark of its own */
};
const vendorsRoute = (): void => {
  /* a route of the vendors module, on a controller that stays */
};
BelongsToModule('vendors')(OtherController.prototype, 'vendorsOfProcess', {
  value: vendorsRoute,
});

const context = (cls: new () => unknown, handler: () => void = plainRoute) =>
  ({ getClass: () => cls, getHandler: () => handler }) as unknown as ExecutionContext;

describe('optional modules', () => {
  const original = process.env.DISABLED_MODULES;
  afterEach(() => {
    if (original === undefined) delete process.env.DISABLED_MODULES;
    else process.env.DISABLED_MODULES = original;
  });

  it('switches nothing off by default', () => {
    expect(parseDisabledModules(undefined).size).toBe(0);
    expect(parseDisabledModules(' ').size).toBe(0);
  });

  it('reads a comma-separated list and rejects unknown names', () => {
    expect([...parseDisabledModules('vave, vendors')]).toEqual(['vave', 'vendors']);
    expect(() => parseDisabledModules('vave,vaev')).toThrow('vaev');
  });

  it('answers 404 for a disabled module and lets everything else through', () => {
    process.env.DISABLED_MODULES = 'vave';
    const guard = new OptionalModuleGuard(new Reflector());
    expect(() => guard.canActivate(context(VaveController))).toThrow(NotFoundException);
    expect(guard.canActivate(context(OtherController))).toBe(true);
  });

  it('lets a tagged module through while it is enabled', () => {
    delete process.env.DISABLED_MODULES;
    expect(
      new OptionalModuleGuard(new Reflector()).canActivate(context(VaveController)),
    ).toBe(true);
  });

  it('answers 404 for one marked route of a controller that otherwise stays', () => {
    process.env.DISABLED_MODULES = 'vendors';
    const guard = new OptionalModuleGuard(new Reflector());
    expect(() => guard.canActivate(context(OtherController, vendorsRoute))).toThrow(
      NotFoundException,
    );
    expect(guard.canActivate(context(OtherController, plainRoute))).toBe(true);
  });
});

describe('the controllers of the optional modules', () => {
  const MODULES = join(__dirname, '../../modules');
  const FOLDERS: Readonly<Record<string, OptionalModule>> = {
    'benchmark-sessions': 'benchmarks',
    vave: 'vave',
    vendors: 'vendors',
    'supplier-evaluation': 'supplier-evaluation',
    'supplier-evaluation-groups': 'supplier-evaluation',
    rfq: 'supplier-evaluation',
    'supplier-nominations': 'supplier-nomination',
    'production-planning': 'production-planning',
    'quality-control': 'quality-control',
    'project-reports': 'project-reports',
  };
  const controllersOf = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return controllersOf(path);
      return name.endsWith('.ts') &&
        !name.endsWith('.spec.ts') &&
        readFileSync(path, 'utf8').includes('@Controller(')
        ? [path]
        : [];
    });

  it.each(Object.entries(FOLDERS))(
    '%s: every controller is marked as %s',
    (folder, module) => {
      const controllers = controllersOf(join(MODULES, folder));
      expect(controllers.length).toBeGreaterThan(0);
      const unmarked = controllers.filter(
        (file) => !readFileSync(file, 'utf8').includes(`@BelongsToModule('${module}')`),
      );
      expect(unmarked.map((file) => file.slice(MODULES.length + 1))).toEqual([]);
    },
  );

  it('the calculators API is not switched off with the Calculators page: the cost dialogs of the kept pages run on it', () => {
    expect(
      readFileSync(join(MODULES, 'calculators/calculators.controller.ts'), 'utf8'),
    ).not.toContain('BelongsToModule');
  });

  it('knows every module the frontend can name, so one DISABLED_MODULES value is valid on both sides', () => {
    expect([...OPTIONAL_MODULES]).toEqual([
      'benchmarks',
      'vave',
      'vendors',
      'supplier-evaluation',
      'supplier-nomination',
      'production-planning',
      'quality-control',
      'project-reports',
      'database-viewer',
      'calculators',
    ]);
  });
});
