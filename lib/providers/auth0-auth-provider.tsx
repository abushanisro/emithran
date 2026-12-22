'use client';

import { useUser } from '@auth0/nextjs-auth0';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { apiConfig } from '@/lib/api/config';
import { devAuthBypassEnabled } from '@/lib/auth/dev-bypass';
import { signOutForInactivity } from '@/lib/auth/session-idle/browser';
import { isSessionIdleBody } from '@/lib/auth/session-idle/policy';
import { sessionSource } from '@/lib/auth/session-source';
import { appReadiness } from '@/lib/core/app-readiness';
import {
  AuthContext,
  type AuthContextType,
  type AuthUser,
  type OrganizationRole,
} from '@/lib/providers/auth-context';

type Me =
  | { state: 'loading' }
  | { state: 'denied' }
  | { state: 'idle' }
  | { state: 'failed' }
  | {
      state: 'ok';
      id: string;
      email: string;
      organizationRole: OrganizationRole | null;
      platformAdmin: boolean;
    };

async function fetchMe(): Promise<Me> {
  try {
    const res = await fetch(`${apiConfig.endpoints.api.v1}/auth/me`, {
      cache: 'no-store',
    });
    if (res.status === 403) return { state: 'denied' };
    if (res.status === 401) {
      if (isSessionIdleBody(await res.json().catch(() => null))) return { state: 'idle' };
    }
    if (!res.ok) return { state: 'failed' };
    const body = (await res.json()) as {
      data?: {
        id?: string;
        email?: string;
        organizationRole?: OrganizationRole | null;
        platformAdmin?: boolean;
      };
    };
    const me = body.data;
    return me?.id
      ? {
          state: 'ok',
          id: me.id,
          email: me.email ?? '',
          organizationRole: me.organizationRole ?? null,
          platformAdmin: me.platformAdmin === true,
        }
      : { state: 'failed' };
  } catch {
    return { state: 'failed' };
  }
}

export function Auth0AuthProvider({ children }: { children: React.ReactNode }) {
  const { user: auth0User, isLoading } = useUser();
  const [me, setMe] = useState<Me>({ state: 'loading' });

  useEffect(() => {
    if (isLoading) return;
    if (!auth0User && !devAuthBypassEnabled()) {
      setMe({ state: 'failed' });
      appReadiness.resetAuth();
      return;
    }
    let cancelled = false;
    void fetchMe().then((result) => {
      if (cancelled) return;
      if (result.state === 'idle') {
        appReadiness.resetAuth();
        void signOutForInactivity();
        return;
      }
      setMe(result);
      if (result.state === 'ok') appReadiness.setAuthValidated();
      else appReadiness.resetAuth();
    });
    return () => {
      cancelled = true;
    };
  }, [auth0User, isLoading]);

  const user = useMemo<AuthUser | null>(
    () =>
      me.state === 'ok'
        ? {
            id: me.id,
            email: me.email,
            user_metadata: {
              full_name: auth0User?.name ?? '',
              avatar_url: auth0User?.picture ?? '',
            },
            organizationRole: me.organizationRole,
            platformAdmin: me.platformAdmin,
          }
        : null,
    [me, auth0User],
  );

  const signOut = useCallback(async () => {
    await sessionSource.signOutThisDevice();
  }, []);

  const value: AuthContextType = {
    user,
    loading:
      isLoading || ((!!auth0User || devAuthBypassEnabled()) && me.state === 'loading'),
    accessDenied: me.state === 'denied',
    signOut,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
