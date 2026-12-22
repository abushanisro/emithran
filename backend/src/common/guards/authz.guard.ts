import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuditService } from '../audit/audit.service';
import { AccessService } from '../authz/access.service';
import { resolveAuthzPolicy } from '../authz/authz-policy';
import { satisfiesOrgRole } from '../authz/org-role';

@Injectable()
export class AuthzGuard implements CanActivate {
  private readonly logger = new Logger(AuthzGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const handler = context.getHandler();
    const controller = context.getClass();
    const policy = resolveAuthzPolicy(this.reflector, handler, controller);
    const route = `${controller.name}.${handler.name}`;

    if (!policy) {
      this.logger.error(
        `${route} declares no authorization policy; refused. Add @Public, @Authenticated, @OrgRole or @PlatformAdmin.`,
      );
      throw new ForbiddenException('This endpoint has no authorization policy.');
    }
    if (policy.kind === 'public') return true;

    const request = context.switchToHttp().getRequest();
    const userId: string | undefined = request.user?.id;
    const token: string | undefined = request.accessToken;
    if (!userId || !token)
      throw new ForbiddenException('No authenticated user on request.');
    if (policy.kind === 'authenticated') return true;

    if (policy.kind === 'platform_admin') {
      if (await this.access.isPlatformAdmin(userId, token)) return true;
      return this.refuse(
        'platform_admin_required',
        userId,
        route,
        'This action is for platform administrators.',
      );
    }

    const { role, organizationId } = await this.access.organizationAccess(userId, token);
    if (satisfiesOrgRole(role, policy.role)) return true;
    return this.refuse(
      `org_role_${policy.role}_required`,
      userId,
      route,
      `This action needs the ${policy.role} role in your organization.`,
      organizationId,
    );
  }

  private async refuse(
    reason: string,
    userId: string,
    route: string,
    message: string,
    organizationId?: string,
  ): Promise<never> {
    this.logger.warn(`${route} refused for ${userId}: ${reason}`);
    await this.audit.recordDenied(reason, userId, {
      actor: { kind: 'user', userId },
      ...(organizationId ? { organizationId } : {}),
    });
    throw new ForbiddenException(message);
  }
}
