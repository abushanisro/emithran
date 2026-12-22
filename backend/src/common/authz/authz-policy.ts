import { SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

export type RequiredOrgRole = 'viewer' | 'member' | 'admin';

export type AuthzPolicy =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | { kind: 'org'; role: RequiredOrgRole }
  | { kind: 'platform_admin' };

export const AUTHZ_POLICY_KEY = 'authzPolicy';

export const Authenticated = () =>
  SetMetadata(AUTHZ_POLICY_KEY, { kind: 'authenticated' } satisfies AuthzPolicy);
export const OrgRole = (role: RequiredOrgRole) =>
  SetMetadata(AUTHZ_POLICY_KEY, { kind: 'org', role } satisfies AuthzPolicy);
export const PlatformAdmin = () =>
  SetMetadata(AUTHZ_POLICY_KEY, { kind: 'platform_admin' } satisfies AuthzPolicy);

type DecoratedTarget = Parameters<Reflector['get']>[1];

export function resolveAuthzPolicy(
  reflector: Reflector,
  handler: DecoratedTarget,
  controller: DecoratedTarget,
): AuthzPolicy | null {
  for (const target of [handler, controller]) {
    if (reflector.get<boolean>(IS_PUBLIC_KEY, target)) return { kind: 'public' };
    const policy = reflector.get<AuthzPolicy | undefined>(AUTHZ_POLICY_KEY, target);
    if (policy) return policy;
  }
  return null;
}

export function describeAuthzPolicy(policy: AuthzPolicy | null): string {
  if (!policy) return 'NONE';
  return policy.kind === 'org' ? `org:${policy.role}` : policy.kind;
}
