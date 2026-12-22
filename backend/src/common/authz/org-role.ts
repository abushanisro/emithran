import type { RequiredOrgRole } from './authz-policy';

export const ORG_ROLES = ['viewer', 'member', 'admin', 'owner'] as const;
export type OrgRoleName = (typeof ORG_ROLES)[number];

const rank = (role: string): number => (ORG_ROLES as readonly string[]).indexOf(role);

export function effectiveOrgRole(roles: readonly string[]): OrgRoleName | null {
  if (roles.length === 0) return null;
  if (roles.some((r) => rank(r) < 0)) return null;
  return roles.reduce((low, r) => (rank(r) < rank(low) ? r : low)) as OrgRoleName;
}

export function satisfiesOrgRole(
  actual: OrgRoleName | null,
  required: RequiredOrgRole,
): boolean {
  return actual !== null && rank(actual) >= rank(required);
}
