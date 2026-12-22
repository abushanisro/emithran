import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getRfqTrackingRecords,
  getRfqTrackingStats,
  createRfqTracking,
  updateRfqTrackingStatus,
  deleteRfqTracking,
} from '../rfq-tracking';
import type {
  CreateRfqTrackingData,
  UpdateTrackingStatusData,
  RfqTrackingRecord,
} from '../rfq-tracking';

export const rfqTrackingKeys = {
  all: ['rfqTracking'] as const,
  lists: () => [...rfqTrackingKeys.all, 'list'] as const,
  list: (projectId?: string) => [...rfqTrackingKeys.lists(), projectId] as const,
  details: () => [...rfqTrackingKeys.all, 'detail'] as const,
  detail: (id: string) => [...rfqTrackingKeys.details(), id] as const,
  stats: () => [...rfqTrackingKeys.all, 'stats'] as const,
  stat: (projectId?: string) => [...rfqTrackingKeys.stats(), projectId] as const,
};

export function useRfqTrackingRecords(projectId?: string) {
  return useQuery({
    queryKey: rfqTrackingKeys.list(projectId),
    queryFn: async () => {
      try {
        const data = await getRfqTrackingRecords(projectId);
        return data || [];
      } catch (error: any) {
        if (
          error?.message?.includes('not found') ||
          error?.message?.includes('does not exist') ||
          error?.status === 404
        ) {
          return [];
        }
        throw error;
      }
    },
    staleTime: 2 * 60 * 1000,
    retry: (failureCount, error: any) => {
      if (
        error?.message?.includes('not found') ||
        error?.message?.includes('does not exist') ||
        error?.status === 404
      ) {
        return false;
      }
      return failureCount < 2;
    },
    retryDelay: 1000,
    throwOnError: false,
  });
}

export function useRfqTrackingStats(projectId?: string) {
  return useQuery({
    queryKey: rfqTrackingKeys.stat(projectId),
    queryFn: async () => {
      try {
        return await getRfqTrackingStats(projectId);
      } catch (error: any) {
        if (
          error?.message?.includes('not found') ||
          error?.message?.includes('does not exist') ||
          error?.status === 404
        ) {
          return {
            totalSent: 0,
            totalResponded: 0,
            totalCompleted: 0,
            avgResponseTime: 0,
            recentActivity: 0,
          };
        }
        throw error;
      }
    },
    staleTime: 10 * 60 * 1000,
    retry: (failureCount, error: any) => {
      if (
        error?.message?.includes('not found') ||
        error?.message?.includes('does not exist') ||
        error?.status === 404
      ) {
        return false;
      }
      return failureCount < 2;
    },
    retryDelay: 1000,
    throwOnError: false,
  });
}

export function useCreateRfqTracking() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateRfqTrackingData) => createRfqTracking(data),
    onSuccess: (newRecord: RfqTrackingRecord) => {
      queryClient.invalidateQueries({ queryKey: rfqTrackingKeys.lists() });
      queryClient.invalidateQueries({ queryKey: rfqTrackingKeys.stats() });

      queryClient.setQueryData(rfqTrackingKeys.detail(newRecord.id), newRecord);
    },
  });
}

export function useUpdateRfqTrackingStatus(projectId?: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      trackingId,
      data,
    }: {
      trackingId: string;
      data: UpdateTrackingStatusData;
    }) => updateRfqTrackingStatus(trackingId, data),
    onSuccess: (_, { trackingId, data }) => {
      queryClient.setQueryData(
        rfqTrackingKeys.detail(trackingId),
        (old: RfqTrackingRecord | undefined) => {
          if (!old) return old;
          return {
            ...old,
            status: data.status,
            ...(data.status === 'completed' && { completedAt: new Date() }),
          };
        },
      );

      queryClient.setQueryData(
        rfqTrackingKeys.list(projectId),
        (old: RfqTrackingRecord[] | undefined) => {
          if (!old || !Array.isArray(old)) return old;
          return old.map((record) =>
            record.id === trackingId
              ? {
                  ...record,
                  status: data.status,
                  ...(data.status === 'completed' && { completedAt: new Date() }),
                }
              : record,
          );
        },
      );

      if (data.status === 'completed') {
        queryClient.setQueryData(rfqTrackingKeys.stat(projectId), (old: any) => {
          if (!old) return old;
          return {
            ...old,
            totalCompleted: (old.totalCompleted || 0) + 1,
          };
        });
      }
    },
  });
}

export function useDeleteRfqTracking(projectId?: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (trackingId: string) => deleteRfqTracking(trackingId),
    onMutate: async (trackingId) => {
      await queryClient.cancelQueries({ queryKey: rfqTrackingKeys.list(projectId) });
      await queryClient.cancelQueries({ queryKey: rfqTrackingKeys.stat(projectId) });

      const previousList = queryClient.getQueryData<RfqTrackingRecord[]>(
        rfqTrackingKeys.list(projectId),
      );
      const previousStats = queryClient.getQueryData(rfqTrackingKeys.stat(projectId));

      queryClient.setQueryData(
        rfqTrackingKeys.list(projectId),
        (old: RfqTrackingRecord[] | undefined) => {
          if (!old || !Array.isArray(old)) return old;
          return old.filter((record) => record.id !== trackingId);
        },
      );

      queryClient.setQueryData(rfqTrackingKeys.stat(projectId), (old: any) => {
        if (!old) return old;
        return {
          ...old,
          totalSent: Math.max(0, (old.totalSent || 0) - 1),
          recentActivity: Math.max(0, (old.recentActivity || 0) - 1),
        };
      });

      return { previousList, previousStats };
    },
    onError: (_err, _trackingId, context) => {
      if (context?.previousList) {
        queryClient.setQueryData(rfqTrackingKeys.list(projectId), context.previousList);
      }
      if (context?.previousStats) {
        queryClient.setQueryData(rfqTrackingKeys.stat(projectId), context.previousStats);
      }
    },
    onSuccess: (_, trackingId) => {
      queryClient.removeQueries({ queryKey: rfqTrackingKeys.detail(trackingId) });

      queryClient.invalidateQueries({ queryKey: rfqTrackingKeys.lists() });
      queryClient.invalidateQueries({ queryKey: rfqTrackingKeys.stats() });
    },
  });
}

export function useInvalidateRfqTracking() {
  const queryClient = useQueryClient();

  return () => {
    queryClient.invalidateQueries({ queryKey: rfqTrackingKeys.all });
  };
}
