import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { DatabaseService } from '../database/database.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class OrganizationContextGuard implements CanActivate {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const userId: string | undefined = request.user?.id;

    if (!userId) {
      throw new ForbiddenException('No authenticated user on request.');
    }

    const { data, error } = await this.databaseService
      .getPrivilegedClient(
        'auth: resolve organization membership before an org context exists',
      )
      .from('organization_members')
      .select('organization_id')
      .eq('user_id', userId)
      .eq('status', 'active');

    if (error) {
      throw new ForbiddenException('Unable to resolve organization membership.');
    }

    const orgIds = [
      ...new Set((data ?? []).map((row: any) => row.organization_id as string)),
    ];

    if (orgIds.length === 0) {
      await this.denied('no_membership', userId);
      throw new ForbiddenException('This account is not a member of any organization.');
    }

    const requestedOrgId = request.headers['x-organization-id'];
    if (requestedOrgId !== undefined) {
      if (typeof requestedOrgId !== 'string' || !requestedOrgId) {
        throw new BadRequestException('X-Organization-Id must be a non-empty string.');
      }
      if (!orgIds.includes(requestedOrgId)) {
        await this.denied(
          'not_a_member',
          userId,
          UUID.test(requestedOrgId) ? requestedOrgId.toLowerCase() : undefined,
        );
        throw new ForbiddenException(
          'You are not a member of the requested organization.',
        );
      }
      request.organizationId = requestedOrgId;
      return true;
    }

    if (orgIds.length === 1) {
      request.organizationId = orgIds[0];
      return true;
    }

    throw new BadRequestException(
      'This account belongs to multiple organizations — specify which one via the X-Organization-Id header.',
    );
  }

  private denied(reason: string, userId: string, organizationId?: string): Promise<void> {
    return this.audit.recordDenied(reason, userId, {
      organizationId,
      actor: { kind: 'user', userId },
    });
  }
}
