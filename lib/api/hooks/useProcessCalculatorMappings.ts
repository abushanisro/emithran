import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../client';

export interface ProcessTaxonomyHint {
  processName: string;
  defaultMachineName: string | null;
  defaultToolShopName: string | null;
  roadmapStatus: string;
  aliases: string[];
  operations: {
    operationCategory: string | null;
    featureType: string | null;
    raw: string;
  }[];
}

export interface ProcessCalculatorMapping {
  id: string;
  processGroup: string;
  processRoute: string;
  operation: string;
  machineClass?: string;
  lhrProcessGroup?: string;
  machineCategory?: string;
  calculatorId?: string;
  calculatorName?: string;
  isActive: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
  canonicalProcessId?: string;
  taxonomy?: ProcessTaxonomyHint;
}

export interface QueryProcessCalculatorMappingsParams {
  processGroup?: string;
  processRoute?: string;
  operation?: string;
  calculatorId?: string;
  isActive?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface CreateProcessCalculatorMappingDto {
  processGroup: string;
  processRoute: string;
  operation: string;
  calculatorId?: string;
  calculatorName?: string;
  isActive?: boolean;
  displayOrder?: number;
}

export interface UpdateProcessCalculatorMappingDto extends Partial<CreateProcessCalculatorMappingDto> {}

const QUERY_KEYS = {
  mappings: (params?: QueryProcessCalculatorMappingsParams) => [
    'process-calculator-mappings',
    params,
  ],
  mapping: (id: string) => ['process-calculator-mapping', id],
};

const processCalculatorMappingsApi = {
  getAll: async (params?: QueryProcessCalculatorMappingsParams) => {
    type Page = {
      mappings: ProcessCalculatorMapping[];
      count: number;
      page: number;
      limit: number;
    };
    const fetchPage = (p?: QueryProcessCalculatorMappingsParams) =>
      apiClient.get<Page>('/processes/calculator-mappings', {
        ...(p !== undefined ? { params: p } : {}),
      });
    const first = await fetchPage(params);
    if (params?.page !== undefined || !first?.mappings) return first;
    const mappings = [...first.mappings];
    for (let page = 2; mappings.length < first.count; page++) {
      const next = await fetchPage({ ...params, page, limit: first.limit });
      if (!next?.mappings?.length) break;
      mappings.push(...next.mappings);
    }
    return { ...first, mappings };
  },

  create: async (data: CreateProcessCalculatorMappingDto) => {
    return apiClient.post<ProcessCalculatorMapping>(
      '/processes/calculator-mappings',
      data,
    );
  },

  update: async (id: string, data: UpdateProcessCalculatorMappingDto) => {
    return apiClient.put<ProcessCalculatorMapping>(
      `/processes/calculator-mappings/${id}`,
      data,
    );
  },

  delete: async (id: string) => {
    return apiClient.delete(`/processes/calculator-mappings/${id}`);
  },

  importExcel: async (file: File, replaceExisting = false) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('replaceExisting', String(replaceExisting));
    return apiClient.uploadFiles<{ imported: number; skipped: number }>(
      '/processes/calculator-mappings/imports',
      formData,
    );
  },

  clearAll: async () => {
    return apiClient.delete<{ deleted: number }>(
      '/processes/calculator-mappings?confirm=delete-all',
    );
  },
};

export function useProcessCalculatorMappings(
  params?: QueryProcessCalculatorMappingsParams | string,
  options?: { enabled?: boolean },
) {
  const queryParams = typeof params === 'string' ? { operation: params } : params;

  return useQuery({
    queryKey: QUERY_KEYS.mappings(queryParams),
    queryFn: () => processCalculatorMappingsApi.getAll(queryParams),
    enabled: options?.enabled !== false,
    staleTime: 1000 * 60 * 10,
    refetchOnMount: true,
    throwOnError: false,
  });
}

export function useCreateProcessCalculatorMapping() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateProcessCalculatorMappingDto) =>
      processCalculatorMappingsApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['process-calculator-mappings'] });
    },
  });
}

export function useUpdateProcessCalculatorMapping() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateProcessCalculatorMappingDto }) =>
      processCalculatorMappingsApi.update(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['process-calculator-mappings'] });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.mapping(id) });
    },
  });
}

export function useDeleteProcessCalculatorMapping() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => processCalculatorMappingsApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['process-calculator-mappings'] });
    },
  });
}

export function useImportProcessCalculatorMappings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, replaceExisting }: { file: File; replaceExisting?: boolean }) =>
      processCalculatorMappingsApi.importExcel(file, replaceExisting),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['process-calculator-mappings'] });
    },
  });
}

export function useClearAllProcessCalculatorMappings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => processCalculatorMappingsApi.clearAll(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['process-calculator-mappings'] });
    },
  });
}
