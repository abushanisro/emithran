'use client';

import {
  QueryClient,
  QueryClientProvider,
  QueryCache,
  MutationCache,
} from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api/client';
import { SESSION_IDLE_TIMEOUT_CODE } from '@/lib/auth/session-idle/policy';
import { toast } from 'sonner';

let hasShownAuthError = false;

export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error) => {
            handleQueryError(error);
          },
        }),
        mutationCache: new MutationCache({
          onError: (error) => {
            handleQueryError(error);
          },
        }),
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000 * 5,
            gcTime: 60 * 1000 * 10,
            refetchOnWindowFocus: false,
            refetchOnMount: false,
            refetchOnReconnect: 'always',
            structuralSharing: true,
            retry: (failureCount, error) => {
              if (error instanceof ApiError && error.isUnauthorized()) {
                return false;
              }
              return failureCount < 1;
            },
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
          },
        },
      }),
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function handleQueryError(error: unknown): void {
  if (error instanceof ApiError && error.code === SESSION_IDLE_TIMEOUT_CODE) {
    return;
  }

  if (
    error instanceof ApiError &&
    (error.isUnauthorized() || error.code === 'AUTH_EXPIRED')
  ) {
    if (hasShownAuthError) {
      return;
    }

    hasShownAuthError = true;

    toast.error('Session expired. Signing you out…', {
      duration: 3000,
      id: 'auth-error',
    });

    if (typeof window !== 'undefined') {
      const currentPath = window.location.pathname + window.location.search;
      if (currentPath !== '/auth' && currentPath !== '/') {
        sessionStorage.setItem('redirectAfterLogin', currentPath);
      }
    }

    if (typeof window !== 'undefined') {
      window.location.replace('/auth');
    }
  }
}
