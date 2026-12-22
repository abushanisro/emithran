import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const OPTIONAL_MODULES = [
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
] as const;
export type OptionalModule = (typeof OPTIONAL_MODULES)[number];

const KEY = 'optionalModule';

export const BelongsToModule = (name: OptionalModule) => SetMetadata(KEY, name);

export function parseDisabledModules(
  raw: string | undefined,
): ReadonlySet<OptionalModule> {
  const names = (raw ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  const unknown = names.filter(
    (n) => !(OPTIONAL_MODULES as readonly string[]).includes(n),
  );
  if (unknown.length > 0)
    throw new Error(
      `DISABLED_MODULES names unknown modules: ${unknown.join(', ')}. Known: ${OPTIONAL_MODULES.join(', ')}`,
    );
  return new Set(names as OptionalModule[]);
}

@Injectable()
export class OptionalModuleGuard implements CanActivate {
  private readonly disabled = parseDisabledModules(process.env.DISABLED_MODULES);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const module = this.reflector.getAllAndOverride<OptionalModule | undefined>(KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (module && this.disabled.has(module)) throw new NotFoundException();
    return true;
  }
}
