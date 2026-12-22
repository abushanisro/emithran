import {
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import { DatabaseService } from '../../common/database/database.service';
import {
  Auth0TokenVerifier,
  TokenRejected,
  type VerifiedLogin,
} from './auth0-token-verifier';
import { sessionKeyFromAuth0Sid } from './session-key';

export interface AuthenticatedRequestUser {
  user: { id: string; email: string; role: 'authenticated' };
  dbToken: string;
  sessionId: string;
}

const MAX_DECISIONS = 5_000;

export interface IdentityPolicy {
  trustedConnections: readonly string[];
  decisionTtlMs: number;
  clientId?: string;
}

const NEW_SIGN_IN_WINDOW_MS = 10 * 60 * 1000;

@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);
  private readonly decisions = new Map<
    string,
    { userId: string; email: string; until: number }
  >();
  private readonly trustedConnections: string[];

  constructor(
    private readonly verifier: Auth0TokenVerifier,
    private readonly db: DatabaseService,
    private readonly policy: IdentityPolicy,
    private readonly now: () => number = Date.now,
  ) {
    this.trustedConnections = policy.trustedConnections
      .map((c) => c.trim())
      .filter((c) => c !== '');
    if (this.trustedConnections.length === 0)
      throw new Error(
        'IdentityService: at least one trusted Auth0 connection is required',
      );
    if (!Number.isInteger(policy.decisionTtlMs) || policy.decisionTtlMs < 0)
      throw new Error('IdentityService: decisionTtlMs must be a whole number >= 0');
  }

  async authenticate(token: string): Promise<AuthenticatedRequestUser> {
    let login;
    try {
      login = await this.verifier.verify(token);
    } catch (error) {
      if (error instanceof TokenRejected && error.isServiceFailure)
        throw this.unavailable('the Auth0 token could not be verified', error);
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (!login.sessionId) throw new UnauthorizedException('Invalid or expired token');
    const sessionId = sessionKeyFromAuth0Sid(login.sessionId);

    const key = `${login.sub}|${login.email ?? ''}|${login.emailVerified}|${login.connection ?? ''}`;
    let decision = this.decisions.get(key);
    if (!decision || decision.until <= this.now()) {
      decision = {
        ...(await this.resolve(login)),
        until: this.now() + this.policy.decisionTtlMs,
      };
      if (this.policy.decisionTtlMs > 0) {
        if (this.decisions.size >= MAX_DECISIONS)
          this.decisions.delete(this.decisions.keys().next().value as string);
        this.decisions.set(key, decision);
      }
    }

    return {
      user: { id: decision.userId, email: decision.email, role: 'authenticated' },
      dbToken: this.db.mintDbUserToken(decision.userId, {
        email: decision.email,
        sessionId,
      }),
      sessionId,
    };
  }

  async verifyNewSignIn(
    accessToken: string,
    idToken: string,
  ): Promise<AuthenticatedRequestUser & { authTimeMs: number }> {
    if (!this.policy.clientId)
      throw new ServiceUnavailableException(
        'A new sign-in cannot be verified: AUTH0_CLIENT_ID is not set on the API',
      );
    const who = await this.authenticate(accessToken);
    let access: VerifiedLogin;
    let signIn;
    try {
      [access, signIn] = await Promise.all([
        this.verifier.verify(accessToken),
        this.verifier.verifyIdToken(idToken, this.policy.clientId),
      ]);
    } catch (error) {
      if (error instanceof TokenRejected && error.isServiceFailure)
        throw this.unavailable('the Auth0 ID token could not be verified', error);
      throw new UnauthorizedException('Invalid sign-in token');
    }
    if (
      signIn.sub !== access.sub ||
      !signIn.sessionId ||
      signIn.sessionId !== access.sessionId
    )
      throw new UnauthorizedException('The sign-in token is for another login');
    if (
      signIn.authTimeMs == null ||
      this.now() - signIn.authTimeMs > NEW_SIGN_IN_WINDOW_MS
    )
      throw new UnauthorizedException('Not a new sign-in');
    return { ...who, authTimeMs: signIn.authTimeMs };
  }

  private unavailable(what: string, cause: unknown): ServiceUnavailableException {
    const c = (typeof cause === 'object' && cause !== null ? cause : {}) as {
      message?: unknown;
      code?: unknown;
    };
    const message =
      typeof c.message === 'string' && c.message !== '' ? c.message : String(cause);
    this.logger.error(
      `Sign-in unavailable: ${what}: ${message}${typeof c.code === 'string' && c.code !== '' ? ` (${c.code})` : ''}`,
    );
    return new ServiceUnavailableException('Sign-in is temporarily unavailable');
  }

  private async resolve(
    login: VerifiedLogin,
  ): Promise<{ userId: string; email: string }> {
    const admin = this.db.getPrivilegedClient(
      'identity: map an Auth0 login to an internal user (service-only functions)',
    );
    const linked = await admin.rpc('link_identity', {
      p_provider: 'auth0',
      p_sub: login.sub,
      p_email: login.email ?? null,
      p_email_verified: login.emailVerified,
      p_connection: login.connection ?? null,
      p_trusted_connections: this.trustedConnections,
    });
    if (linked.error) throw this.unavailable('link_identity failed', linked.error);
    const userId = linked.data as string | null;
    if (!userId)
      throw new ForbiddenException('This account has not been invited to EMITHRAN');

    const account = await admin.rpc('identity_user_email', { p_user_id: userId });
    if (account.error)
      throw this.unavailable('identity_user_email failed', account.error);
    const email = account.data;
    if (typeof email !== 'string' || email === '')
      throw new ForbiddenException('This account has not been invited to EMITHRAN');
    return { userId, email };
  }
}
