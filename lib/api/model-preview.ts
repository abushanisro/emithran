import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { previewPollMs } from '@/lib/models/model-view';
import {
  mergeModelViews,
  ModelViewWatcher,
  type ListedModel,
  type ModelViewRow,
} from '@/lib/models/model-view-watch';

import { apiClient } from './client';
import { useAuthEnabledWith } from './hooks/useAuthEnabled';
import { BACKOFF_CAP_MS } from './poll-backoff';

export interface ModelPreview {
  status: 'none' | 'preparing' | 'ready' | 'failed';
  modelUrl?: string;
  fileName?: string;
  posterUrl?: string;
  message?: string;
  noShape?: boolean;
}

export const modelPreviewApi = {
  get: (itemId: string) =>
    apiClient.get<ModelPreview>(`/bom-items/${itemId}/model-preview`, {
      timeout: 30_000,
    }),
  retry: (itemId: string) =>
    apiClient.post<ModelPreview>(
      `/bom-items/${itemId}/model-preview/retries`,
      {},
      { timeout: 30_000 },
    ),
  views: async (itemIds: string[]): Promise<ModelViewRow[] | null> =>
    (
      await apiClient.get<{ items: ModelViewRow[] }>(
        `/model-views?itemIds=${itemIds.join(',')}`,
        { timeout: 30_000, silent: true },
      )
    )?.items ?? null,
};

export const modelPreviewKey = (itemId: string | undefined) =>
  ['bom-items', itemId, 'model-preview'] as const;

export function useModelPreview(itemId: string | undefined) {
  const queryClient = useQueryClient();
  const waitingSince = useRef<number | null>(null);
  const query = useQuery({
    queryKey: modelPreviewKey(itemId),
    queryFn: () =>
      itemId
        ? modelPreviewApi.get(itemId)
        : Promise.reject(new Error('No part to ask about.')),
    enabled: useAuthEnabledWith(!!itemId),
    staleTime: 20 * 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: (current) => {
      if (current.state.status === 'error')
        return Math.min(
          6_000 * 2 ** Math.min(current.state.fetchFailureCount, 4),
          BACKOFF_CAP_MS,
        );
      if (current.state.data?.status !== 'preparing') return false;
      waitingSince.current ??= Date.now();
      return previewPollMs(Date.now() - waitingSince.current);
    },
  });

  const status = query.data?.status;
  const wasPreparing = useRef(false);
  useEffect(() => {
    if (status === 'preparing') wasPreparing.current = true;
    else if (status === 'ready' && wasPreparing.current) {
      wasPreparing.current = false;
      waitingSince.current = null;
      void queryClient.invalidateQueries({ queryKey: ['bom-items', 'list'] });
    }
  }, [status, queryClient]);

  return query;
}

let listClient: QueryClient | null = null;
const listWatcher = new ModelViewWatcher({
  fetchViews: (ids) => modelPreviewApi.views(ids),
  apply: (rows) => {
    listClient?.setQueriesData<{ items: ListedModel[] }>(
      { queryKey: ['bom-items', 'list'] },
      (list) => {
        if (!list?.items) return list;
        const items = mergeModelViews(list.items, rows);
        return items === list.items ? list : { ...list, items: [...items] };
      },
    );
  },
});

export function useModelViewWatch(itemId: string, awaiting: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!awaiting) return undefined;
    listClient = queryClient;
    return listWatcher.watch(itemId);
  }, [itemId, awaiting, queryClient]);
}
