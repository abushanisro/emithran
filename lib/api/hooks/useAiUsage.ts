import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { onAiUsage } from '@/lib/ai/usage-events';
import { aiUsageApi } from '@/lib/api/ai-usage';

import { useAuthEnabled } from './useAuthEnabled';

const KEY = ['ai-usage'] as const;
const ACCOUNT_KEY = ['ai-account'] as const;
const PROJECT_KEY = ['ai-usage-project'] as const;
const CALLS_KEY = ['ai-usage-calls'] as const;
const CALLS_SHOWN = 8;
const ACCOUNT_POLL_MS = 5 * 60_000;
const POLL_MS = 15_000;

export function useAiUsage() {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onAiUsage(() => {
        void queryClient.invalidateQueries({ queryKey: KEY });
      }),
    [queryClient],
  );
  return useQuery({
    queryKey: KEY,
    queryFn: () => aiUsageApi.get(),
    enabled: useAuthEnabled(),
    staleTime: 5_000,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });
}

export function useAiCalls() {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onAiUsage(() => {
        void queryClient.invalidateQueries({ queryKey: CALLS_KEY });
      }),
    [queryClient],
  );
  return useQuery({
    queryKey: CALLS_KEY,
    queryFn: () => aiUsageApi.calls(CALLS_SHOWN),
    enabled: useAuthEnabled(),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export function useAiAccount() {
  return useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: () => aiUsageApi.account(),
    enabled: useAuthEnabled(),
    staleTime: ACCOUNT_POLL_MS,
    refetchInterval: ACCOUNT_POLL_MS,
    retry: false,
  });
}

export function useProjectAiSpend(projectId: string | undefined) {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onAiUsage(() => {
        void queryClient.invalidateQueries({ queryKey: PROJECT_KEY });
      }),
    [queryClient],
  );
  const signedIn = useAuthEnabled();
  return useQuery({
    queryKey: [...PROJECT_KEY, projectId],
    queryFn: () => aiUsageApi.project(projectId ?? ''),
    enabled: signedIn && Boolean(projectId),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
