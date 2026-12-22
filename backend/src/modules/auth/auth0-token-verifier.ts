import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface VerifiedLogin {
  provider: 'auth0';
  sub: string;
  email?: string;
  emailVerified: boolean;
  sessionId?: string;
  connection?: string;
  expiresAt: number;
}

export interface VerifiedSignIn {
  sub: string;
  sessionId?: string;
  authTimeMs?: number;
}

export type RejectionCode =
  | 'malformed'
  | 'expired'
  | 'bad_signature'
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'no_subject'
  | 'keys_unavailable';

export class TokenRejected extends Error {
  constructor(
    readonly code: RejectionCode,
    message: string,
  ) {
    super(message);
  }
  get isServiceFailure(): boolean {
    return this.code === 'keys_unavailable';
  }
}

export interface Auth0VerifierOptions {
  issuer: string;
  audience: string;
  claimNamespace: string;
  keys: JWTVerifyGetKey;
  clockToleranceSeconds?: number;
}

export class Auth0TokenVerifier {
  constructor(private readonly options: Auth0VerifierOptions) {}

  static forTenant(
    domain: string,
    audience: string,
    claimNamespace: string,
  ): Auth0TokenVerifier {
    const issuer = `https://${domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}/`;
    const keys = createRemoteJWKSet(new URL(`${issuer}.well-known/jwks.json`), {
      timeoutDuration: 5_000,
      cooldownDuration: 30_000,
      cacheMaxAge: 600_000,
    });
    return new Auth0TokenVerifier({ issuer, audience, claimNamespace, keys });
  }

  async verifyIdToken(token: string, clientId: string): Promise<VerifiedSignIn> {
    if (typeof token !== 'string' || token.split('.').length !== 3)
      throw new TokenRejected('malformed', 'not a JWT');
    try {
      const { payload } = await jwtVerify(token, this.options.keys, {
        issuer: this.options.issuer,
        audience: clientId,
        algorithms: ['RS256'],
        clockTolerance: this.options.clockToleranceSeconds ?? 5,
      });
      if (typeof payload.sub !== 'string' || payload.sub === '')
        throw new TokenRejected('no_subject', 'the token names nobody');
      const sid = payload.sid as unknown;
      const authTime = payload.auth_time as unknown;
      return {
        sub: payload.sub,
        ...(typeof sid === 'string' && sid !== '' && { sessionId: sid }),
        ...(typeof authTime === 'number' &&
          Number.isFinite(authTime) && { authTimeMs: authTime * 1000 }),
      };
    } catch (error) {
      throw translate(error);
    }
  }

  async verify(token: string): Promise<VerifiedLogin> {
    if (typeof token !== 'string' || token.split('.').length !== 3)
      throw new TokenRejected('malformed', 'not a JWT');
    try {
      const { payload } = await jwtVerify(token, this.options.keys, {
        issuer: this.options.issuer,
        audience: this.options.audience,
        algorithms: ['RS256'],
        clockTolerance: this.options.clockToleranceSeconds ?? 5,
      });
      if (typeof payload.sub !== 'string' || payload.sub === '')
        throw new TokenRejected('no_subject', 'the token names nobody');
      const ns = this.options.claimNamespace;
      const email = payload[`${ns}email`] as unknown;
      const verified = payload[`${ns}email_verified`] as unknown;
      const sid = payload[`${ns}sid`] as unknown;
      const connection = payload[`${ns}connection`] as unknown;
      return {
        provider: 'auth0',
        sub: payload.sub,
        ...(typeof email === 'string' && email !== '' && { email: email.toLowerCase() }),
        emailVerified: verified === true,
        ...(typeof sid === 'string' && sid !== '' && { sessionId: sid }),
        ...(typeof connection === 'string' && connection !== '' && { connection }),
        expiresAt: payload.exp ?? 0,
      };
    } catch (error) {
      throw translate(error);
    }
  }
}

function translate(error: unknown): TokenRejected {
  if (error instanceof TokenRejected) return error;
  if (error instanceof errors.JWTExpired)
    return new TokenRejected('expired', 'the token has expired');
  if (error instanceof errors.JWTClaimValidationFailed) {
    return error.claim === 'aud'
      ? new TokenRejected('wrong_audience', 'the token is for another API')
      : error.claim === 'iss'
        ? new TokenRejected('wrong_issuer', 'the token was issued by someone else')
        : new TokenRejected('malformed', `claim ${error.claim} is not acceptable`);
  }
  if (
    error instanceof errors.JWKSTimeout ||
    (error instanceof Error &&
      /fetch|network|ECONN|ENOTFOUND|socket/i.test(error.message) &&
      !(error instanceof errors.JOSEError))
  ) {
    return new TokenRejected('keys_unavailable', 'could not fetch the signing keys');
  }
  if (
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JWKSMultipleMatchingKeys
  ) {
    return new TokenRejected(
      'bad_signature',
      'the signature does not match any key of the tenant',
    );
  }
  return new TokenRejected(
    'malformed',
    error instanceof Error ? error.message : 'unreadable token',
  );
}
