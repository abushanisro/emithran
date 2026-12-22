import { useAuth } from '@/lib/providers/auth';
import { appReadiness } from '@/lib/core/app-readiness';
import { useState, useEffect } from 'react';

interface UseAuthEnabledOptions {
  enabled?: boolean;
}

export function useAuthEnabled(options?: UseAuthEnabledOptions): boolean {
  const { user, loading } = useAuth();
  const [isAppReady, setIsAppReady] = useState(appReadiness.isReady());

  useEffect(() => {
    const unsubscribe = appReadiness.addListener(() => {
      setIsAppReady(appReadiness.isReady());
    });
    return unsubscribe;
  }, []);

  const isAuthReady = !!user && !loading;
  const isExplicitlyEnabled = options?.enabled !== false;

  return isAuthReady && isAppReady && isExplicitlyEnabled;
}

export function useAuthEnabledWith(
  customCondition: boolean,
  options?: UseAuthEnabledOptions,
): boolean {
  const isAuthEnabled = useAuthEnabled(options);
  return isAuthEnabled && customCondition;
}
