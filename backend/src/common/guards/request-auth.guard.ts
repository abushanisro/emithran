import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RefusedSignIns, refusedSignInLimit } from './refused-sign-ins';
import { IdentityService } from '../../modules/auth/identity.service';
import { DatabaseService } from '../database/database.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SessionActivityService } from '../session/session-activity.service';

@Injectable()
export class RequestAuthGuard implements CanActivate {
  private adminUserId: string | null = null;
  private adminUserIdLookup: Promise<string | null> | null = null;
  private get adminUserEmail(): string {
    return this.databaseService.getAdminFallbackEmail() ?? '';
  }
  private readonly refused = new RefusedSignIns(refusedSignInLimit());

  constructor(
    private reflector: Reflector,
    private databaseService: DatabaseService,
    private sessionActivity: SessionActivityService,
    private identity: IdentityService,
  ) {}

  private get bypassAllowed(): boolean {
    return this.databaseService.isDevAuthBypassEnabled();
  }

  private async resolveAdminUserId(): Promise<string | null> {
    if (this.adminUserId !== null) return this.adminUserId;
    this.adminUserIdLookup ??= this.databaseService.getAdminUserId();
    this.adminUserId = await this.adminUserIdLookup;
    if (this.adminUserId === null) this.adminUserIdLookup = null;
    return this.adminUserId;
  }

  private async getAdminFallbackUser() {
    const id = await this.resolveAdminUserId();
    if (!id) {
      throw new UnauthorizedException(
        'No authenticated user, and the development auth bypass has no identity to act as. ' +
          'Set ADMIN_FALLBACK_EMAIL to an existing account, or send a valid bearer token.',
      );
    }
    return { id, email: this.adminUserEmail, role: 'admin' };
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const authHeader: unknown = request.headers.authorization;
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.substring(7)
        : null;

    if (!token) {
      if (!this.bypassAllowed) {
        throw new UnauthorizedException('Authentication required');
      }
      const user = await this.getAdminFallbackUser();
      request.user = user;
      request.accessToken = this.databaseService.mintDbUserToken(user.id, {
        email: user.email,
      });
      return true;
    }

    const retryAfter = this.refused.retryAfterSeconds(token);
    if (retryAfter > 0) {
      context
        .switchToHttp()
        .getResponse<{ setHeader(name: string, value: string): void }>()
        .setHeader('Retry-After', String(retryAfter));
      throw new HttpException(
        'This sign-in was refused too many times. Try again in a minute.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const who = await this.identity.authenticate(token).catch((error: unknown) => {
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException)
        this.refused.record(token);
      throw error;
    });
    await this.sessionActivity
      .assertActive(who.sessionId, who.user.id)
      .catch((error: unknown) => {
        if (error instanceof UnauthorizedException) this.refused.record(token);
        throw error;
      });
    request.user = who.user;
    request.accessToken = who.dbToken;
    request.sessionId = who.sessionId;
    return true;
  }
}
