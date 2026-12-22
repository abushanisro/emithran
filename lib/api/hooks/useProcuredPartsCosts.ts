import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../client';
import { toast } from 'sonner';

export interface CreateProcuredPartsCostDto {
  bomItemId: string;
  partName: string;
  partNumber?: string;
  supplierName?: string;
  supplierId?: string;
  unitCost: number;
  quantity: number;
  scrapPercentage?: number;
  defectRatePercentage?: number;
  overheadPercentage?: number;
  freightCost?: number;
  dutyCost?: number;
  moq?: number;
  leadTimeDays?: number;
  currency?: string;
  costBreakdown?: Record<string, any>;
  notes?: string;
  isActive?: boolean;
}

export interface UpdateProcuredPartsCostDto {
  partName?: string;
  partNumber?: string;
  supplierName?: string;
  supplierId?: string;
  unitCost?: number;
  quantity?: number;
  scrapPercentage?: number;
  defectRatePercentage?: number;
  overheadPercentage?: number;
  freightCost?: number;
  dutyCost?: number;
  moq?: number;
  leadTimeDays?: number;
  currency?: string;
  costBreakdown?: Record<string, any>;
  notes?: string;
  isActive?: boolean;
}

export interface ProcuredPartsCostRecord {
  id: string;
  bomItemId: string;
  userId: string;
  partName: string;
  partNumber?: string;
  supplierName?: string;
  supplierId?: string;
  unitCost: number;
  quantity: number;
  scrapPercentage: number;
  defectRatePercentage: number;
  overheadPercentage: number;
  freightCost: number;
  dutyCost: number;
  baseCost: number;
  scrapAdjustment: number;
  defectAdjustment: number;
  overheadCost: number;
  totalCost: number;
  moq?: number;
  leadTimeDays?: number;
  currency: string;
  costBreakdown?: Record<string, any>;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProcuredPartsCostListResponse {
  items: ProcuredPartsCostRecord[];
  total: number;
  page: number;
  limit: number;
}

export function useProcuredPartsCosts(params?: {
  bomItemId?: string;
  supplierName?: string;
  search?: string;
  isActive?: boolean;
  page?: number;
  limit?: number;
}) {
  return useQuery<ProcuredPartsCostListResponse>({
    queryKey: ['procured-parts-costs', params],
    queryFn: async () => {
      const response = await apiClient.get<ProcuredPartsCostListResponse>(
        '/procured-parts-costs',
        { ...(params !== undefined ? { params } : {}), silent: true },
      );

      if (!response) {
        return {
          items: [],
          total: 0,
          page: params?.page || 1,
          limit: params?.limit || 100,
        };
      }

      return response;
    },
    enabled: !!params?.bomItemId,
    staleTime: 30000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateProcuredPartsCost() {
  const queryClient = useQueryClient();

  return useMutation<ProcuredPartsCostRecord, Error, CreateProcuredPartsCostDto>({
    mutationFn: async (data: CreateProcuredPartsCostDto) => {
      const response = await apiClient.post<ProcuredPartsCostRecord>(
        '/procured-parts-costs',
        data,
      );

      if (!response) {
        throw new Error('Failed to create procured part cost');
      }

      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procured-parts-costs'] });
      queryClient.invalidateQueries({ queryKey: ['bom-item-costs'] });
      toast.success('Procured part cost created successfully');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to create procured part cost');
    },
  });
}

export function useUpdateProcuredPartsCost() {
  const queryClient = useQueryClient();

  return useMutation<
    ProcuredPartsCostRecord,
    Error,
    { id: string; data: UpdateProcuredPartsCostDto }
  >({
    mutationFn: async ({ id, data }) => {
      const response = await apiClient.put<ProcuredPartsCostRecord>(
        `/procured-parts-costs/${id}`,
        data,
      );

      if (!response) {
        throw new Error('Failed to update procured part cost');
      }

      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procured-parts-costs'] });
      queryClient.invalidateQueries({ queryKey: ['bom-item-costs'] });
      toast.success('Procured part cost updated successfully');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to update procured part cost');
    },
  });
}

export function useDeleteProcuredPartsCost() {
  const queryClient = useQueryClient();

  return useMutation<{ message: string }, Error, string>({
    mutationFn: async (id: string) => {
      const response = await apiClient.delete<{ message: string }>(
        `/procured-parts-costs/${id}`,
      );

      if (!response) {
        throw new Error('Failed to delete procured part cost');
      }

      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procured-parts-costs'] });
      queryClient.invalidateQueries({ queryKey: ['bom-item-costs'] });
      toast.success('Procured part cost deleted successfully');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to delete procured part cost');
    },
  });
}
