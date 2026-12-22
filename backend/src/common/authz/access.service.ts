import { Injectable, ServiceUnavailableException } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { effectiveOrgRole, type OrgRoleName } from './org-role';

@Injectable()
export class AccessService {
  constructor(private readonly database: DatabaseService) {}

  async organizationRole(
    userId: string,
    accessToken: string,
  ): Promise<OrgRoleName | null> {
    return (await this.organizationAccess(userId, accessToken)).role;
  }

  async organizationAccess(
    userId: string,
    accessToken: string,
  ): Promise<{ role: OrgRoleName | null; organizationId?: string }> {
    const { data, error } = await this.database
      .getUserClient(accessToken)
      .from('organization_members')
      .select('role, organization_id')
      .eq('user_id', userId)
      .eq('status', 'active');
    if (error)
      throw new ServiceUnavailableException('Unable to resolve organization role.');
    const rows = (data ?? []) as Array<{ role: string; organization_id?: string | null }>;
    const role = effectiveOrgRole(rows.map((m) => m.role));
    const limiting = role
      ? rows.find((m) => m.role === role)?.organization_id
      : undefined;
    return { role, ...(limiting ? { organizationId: limiting } : {}) };
  }

  async isPlatformAdmin(userId: string, accessToken: string): Promise<boolean> {
    const { data, error } = await this.database
      .getUserClient(accessToken)
      .rpc('is_platform_admin', { p_user_id: userId });
    if (error)
      throw new ServiceUnavailableException('Unable to resolve platform admin status.');
    return data === true;
  }
}
