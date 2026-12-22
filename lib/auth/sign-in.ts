const LOGIN = '/auth/login?prompt=login';

export const SIGN_IN_PATH = `${LOGIN}&connection=Username-Password-Authentication`;

export function ssoSignInPath(
  connection = process.env.NEXT_PUBLIC_AUTH0_SSO_CONNECTION,
): string | null {
  const name = connection?.trim();
  return name ? `${LOGIN}&connection=${encodeURIComponent(name)}` : null;
}
