import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../client';
import { toast } from 'sonner';

export enum LogisticsType {
  PACKAGING = 'packaging',
  INBOUND = 'inbound',
  OUTBOUND = 'outbound',
  STORAGE = 'storage',
}

export enum CostBasis {
  PER_UNIT = 'per_unit',
  PER_BATCH = 'per_batch',
  PER_KG = 'per_kg',
  PER_KM = 'per_km',
}

export interface CreatePackagingLogisticsCostDto {
  bomItemId: string;
  costName: string;
  logisticsType: LogisticsType;
  modeOfTransport?: string;
  calculatorId?: string;
  calculatorName?: string;
  costBasis: CostBasis;
  parameters?: Record<string, any>;
  unitCost: number;
  quantity: number;
  costBreakdown?: Record<string, any>;
  notes?: string;
  isActive?: boolean;
}

export interface UpdatePackagingLogisticsCostDto {
  costName?: string;
  logisticsType?: LogisticsType;
  modeOfTransport?: string;
  calculatorId?: string;
  calculatorName?: string;
  costBasis?: CostBasis;
  parameters?: Record<string, any>;
  unitCost?: number;
  quantity?: number;
  costBreakdown?: Record<string, any>;
  notes?: string;
  isActive?: boolean;
}

export interface PackagingLogisticsCostRecord {
  id: string;
  bomItemId: string;
  userId: string;
  costName: string;
  logisticsType: LogisticsType;
  modeOfTransport?: string;
  calculatorId?: string;
  calculatorName?: string;
  costBasis: CostBasis;
  parameters?: Record<string, any>;
  unitCost: number;
  quantity: number;
  totalCost: number;
  costBreakdown?: Record<string, any>;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PackagingLogisticsCostListResponse {
  items: PackagingLogisticsCostRecord[];
  total: number;
  page: number;
  limit: number;
}

export function usePackagingLogisticsCosts(params?: {
  bomItemId?: string;
  logisticsType?: LogisticsType;
  search?: string;
  isActive?: boolean;
  page?: number;
  limit?: number;
}) {
  return useQuery<PackagingLogisticsCostListResponse>({
    queryKey: ['packaging-logistics-costs', params],
    queryFn: async () => {
      const response = await apiClient.get<PackagingLogisticsCostListResponse>(
        '/packaging-logistics-costs',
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

export interface FreightRateBenchmark {
  rateType: string;
  rateUsdPerKg: number;
}

export function useFreightRateBenchmarks() {
  return useQuery<FreightRateBenchmark[]>({
    queryKey: ['freight-rate-benchmarks'],
    queryFn: async () => {
      const response = await apiClient.get<FreightRateBenchmark[]>(
        '/packaging-logistics-costs/freight-rate-benchmarks',
        { silent: true },
      );
      return response ?? [];
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreatePackagingLogisticsCost() {
  const queryClient = useQueryClient();

  return useMutation<
    PackagingLogisticsCostRecord,
    Error,
    CreatePackagingLogisticsCostDto
  >({
    mutationFn: async (data: CreatePackagingLogisticsCostDto) => {
      const response = await apiClient.post<PackagingLogisticsCostRecord>(
        '/packaging-logistics-costs',
        data,
      );

      if (!response) {
        throw new Error('Failed to create packaging/logistics cost');
      }

      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging-logistics-costs'] });
      queryClient.invalidateQueries({ queryKey: ['bom-item-costs'] });
      toast.success('Packaging/logistics cost created successfully');
    },
    onError: (error: any) => {
      toast.error(
        error.response?.data?.message || 'Failed to create packaging/logistics cost',
      );
    },
  });
}

export function useUpdatePackagingLogisticsCost() {
  const queryClient = useQueryClient();

  return useMutation<
    PackagingLogisticsCostRecord,
    Error,
    { id: string; data: UpdatePackagingLogisticsCostDto }
  >({
    mutationFn: async ({ id, data }) => {
      const response = await apiClient.put<PackagingLogisticsCostRecord>(
        `/packaging-logistics-costs/${id}`,
        data,
      );

      if (!response) {
        throw new Error('Failed to update packaging/logistics cost');
      }

      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging-logistics-costs'] });
      queryClient.invalidateQueries({ queryKey: ['bom-item-costs'] });
      toast.success('Packaging/logistics cost updated successfully');
    },
    onError: (error: any) => {
      toast.error(
        error.response?.data?.message || 'Failed to update packaging/logistics cost',
      );
    },
  });
}

export function useDeletePackagingLogisticsCost() {
  const queryClient = useQueryClient();

  return useMutation<{ message: string }, Error, string>({
    mutationFn: async (id: string) => {
      const response = await apiClient.delete<{ message: string }>(
        `/packaging-logistics-costs/${id}`,
      );

      if (!response) {
        throw new Error('Failed to delete packaging/logistics cost');
      }

      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging-logistics-costs'] });
      queryClient.invalidateQueries({ queryKey: ['bom-item-costs'] });
      toast.success('Packaging/logistics cost deleted successfully');
    },
    onError: (error: any) => {
      toast.error(
        error.response?.data?.message || 'Failed to delete packaging/logistics cost',
      );
    },
  });
}
