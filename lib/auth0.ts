import { Auth0Client } from '@auth0/nextjs-auth0/server';
import { NextResponse } from 'next/server';

import { reportNewSignIn } from '@/lib/server/new-sign-in';

let client: Auth0Client | undefined;

export function getAuth0(): Auth0Client {
  const audience = process.env.AUTH0_AUDIENCE;
  if (!audience)
    throw new Error(
      'AUTH0_AUDIENCE is not set: Auth0 would issue a token the backend cannot accept',
    );
  client ??= new Auth0Client({
    authorizationParameters: {
      audience,
      scope: 'openid profile email offline_access',
      max_age: 8 * 60 * 60,
    },
    signInReturnToPath: '/',
    session: { rolling: false, absoluteDuration: 8 * 60 * 60 },
    enableAccessTokenEndpoint: false,
    beforeSessionSaved: (session) => {
      const { sub, name, picture } = session.user;
      const { sid, createdAt } = session.internal;
      return Promise.resolve({
        ...session,
        user: {
          sub,
          ...(name != null && { name }),
          ...(picture != null && { picture }),
          sid: `${sid}.${createdAt}`,
        },
      });
    },
    onCallback: async (error, ctx, session) => {
      const base = ctx.appBaseUrl ?? process.env.APP_BASE_URL;
      if (!error) {
        await reportNewSignIn(session?.tokenSet.accessToken, session?.tokenSet.idToken);
        const target = new URL(ctx.returnTo ?? '/', base);
        return NextResponse.redirect(
          target.origin === new URL('/', base).origin ? target : new URL('/', base),
        );
      }
      console.error(
        `Auth0 sign-in failed (${error.code}): ${error.cause instanceof Error ? error.cause.message : error.message}`,
      );
      return NextResponse.redirect(
        new URL(`/auth?error=${encodeURIComponent(error.code)}`, base),
      );
    },
  });
  return client;
}
