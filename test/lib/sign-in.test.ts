import { describe, expect, it } from 'vitest';

import { SIGN_IN_PATH, ssoSignInPath } from '@/lib/auth/sign-in';

describe('sign-in addresses', () => {
  it('signs in through Auth0, always asking, and through the configured connection for SSO', () => {
    expect(SIGN_IN_PATH).toBe(
      '/auth/login?prompt=login&connection=Username-Password-Authentication',
    );
    expect(ssoSignInPath('emithran-auth')).toBe(
      '/auth/login?prompt=login&connection=emithran-auth',
    );
  });

  it('has no SSO address, and so no button, when no connection is configured: no fallback to Google social login', () => {
    expect(ssoSignInPath(undefined)).toBeNull();
    expect(ssoSignInPath('')).toBeNull();
    expect(ssoSignInPath('   ')).toBeNull();
  });

  it('encodes the connection name', () => {
    expect(ssoSignInPath('a&b')).toBe('/auth/login?prompt=login&connection=a%26b');
  });
});
