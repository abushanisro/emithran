import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DbTokenMinter } from '../db/db-token';
import { createDbClient, type DbClient } from '../db/postgrest-client';
import { currentRequestAuth } from '../request-context/request-auth-context';
import { privilegedSite, recordPrivilegedClientCall } from '../../telemetry/metrics';

@Injectable()
export class DatabaseService {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly postgrestUrl: string;
  private readonly minter: DbTokenMinter;

  constructor(private readonly configService: ConfigService) {
    this.postgrestUrl = this.configService.getOrThrow<string>('POSTGREST_URL');
    this.minter = new DbTokenMinter(
      this.configService.getOrThrow<string>('DB_JWT_SECRET'),
    );
  }

  getClient(accessToken: string): DbClient {
    if (typeof accessToken !== 'string' || accessToken.trim() === '') {
      throw new UnauthorizedException(
        'Access token is required for a user-scoped database client',
      );
    }
    return createDbClient(this.postgrestUrl, this.minter.renewing(accessToken));
  }

  getUserClient(explicitAccessToken?: string | null): DbClient {
    if (typeof explicitAccessToken === 'string' && explicitAccessToken.trim() !== '') {
      return this.getClient(explicitAccessToken);
    }
    const auth = currentRequestAuth();
    if (!auth) {
      throw new UnauthorizedException(
        'No authenticated request in scope. Use getPrivilegedClient(reason) only for work that genuinely has no user context.',
      );
    }
    return this.getClient(auth.accessToken);
  }

  getPrivilegedClient(reason: string): DbClient {
    if (!reason || !reason.trim()) {
      throw new Error('getPrivilegedClient requires a non-empty reason');
    }
    this.logger.debug(`privileged client: ${reason}`);
    recordPrivilegedClientCall(privilegedSite(reason));
    return createDbClient(this.postgrestUrl, () => this.minter.forService());
  }

  mintDbUserToken(
    userId: string,
    extra: { email?: string; sessionId?: string } = {},
  ): string {
    return this.minter.forUser(userId, extra);
  }

  isDevAuthBypassEnabled(): boolean {
    return (
      process.env.NODE_ENV !== 'production' &&
      this.configService.get<string>('ALLOW_DEV_AUTH_BYPASS') === 'true'
    );
  }

  getAdminFallbackEmail(): string | null {
    return this.configService.get<string>('ADMIN_FALLBACK_EMAIL')?.trim() || null;
  }

  async getAdminUserId(): Promise<string | null> {
    const adminEmail = this.getAdminFallbackEmail();
    if (!adminEmail) {
      this.logger.warn(
        'ADMIN_FALLBACK_EMAIL is not set — the development auth bypass has no account to act as. Requests without a bearer token will be rejected.',
      );
      return null;
    }
    const { data, error } = await this.getPrivilegedClient(
      'dev-bypass: find ADMIN_FALLBACK_EMAIL in the directory',
    ).rpc('directory_find_by_email', { p_email: adminEmail });
    if (error) {
      this.logger.warn(`Failed to get admin user ID: ${error.message}`);
      return null;
    }
    const id = (data as string | null) ?? null;
    if (!id) this.logger.warn(`No account matches ADMIN_FALLBACK_EMAIL '${adminEmail}'.`);
    return id;
  }
}
