import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { mhrApi } from '../mhr';
import type {
  CreateMHRData,
  UpdateMHRData,
  MHRQuery,
  MHRListResponse,
  MHRRecord,
  MHRReferenceDetail,
} from '../mhr';
import { ApiError } from '../client';
import { toast } from 'sonner';

export const mhrKeys = {
  all: ['mhr'] as const,
  lists: () => [...mhrKeys.all, 'list'] as const,
  list: (query?: MHRQuery) => [...mhrKeys.lists(), query] as const,
  picker: (location?: string) => [...mhrKeys.lists(), 'picker', location ?? ''] as const,
  details: () => [...mhrKeys.all, 'detail'] as const,
  detail: (id: string) => [...mhrKeys.details(), id] as const,
};

export function useMHRRecords(query?: MHRQuery, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: mhrKeys.list(query),
    queryFn: () => mhrApi.getAll(query),
    staleTime: 1000 * 60 * 5,
    enabled: options?.enabled !== false,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: 'always',
    throwOnError: false,
  });
}

export const MHR_PICKER_STALE_MS = 1000 * 60 * 10;

export function useMHRPickerRows(location?: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: mhrKeys.picker(location),
    queryFn: () => mhrApi.getPickerRows(location),
    staleTime: MHR_PICKER_STALE_MS,
    enabled: options?.enabled !== false,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: true,
  });
}

export function useMHRRecord(
  id: string,
  options?: { enabled?: boolean; retry?: boolean },
) {
  return useQuery({
    queryKey: mhrKeys.detail(id),
    queryFn: () => mhrApi.getById(id),
    enabled: options?.enabled !== false && !!id,
    staleTime: 1000 * 60 * 5,
    refetchOnMount: 'always',
    retry: (failureCount, error) => {
      if (options?.retry === false) return false;
      const apiError = error as ApiError;
      if (apiError?.statusCode === 404 || apiError?.statusCode === 400) {
        return false;
      }
      return failureCount < 3;
    },
    refetchOnWindowFocus: (query) => {
      return query.state.status !== 'error';
    },
  });
}

export function useMHRReferenceDetail(
  id: string | undefined | null,
  options?: { enabled?: boolean },
) {
  return useQuery<MHRReferenceDetail>({
    queryKey: [...mhrKeys.all, 'reference-detail', id ?? '__none__'],
    queryFn: () => mhrApi.getReferenceDetail(id as string),
    enabled: !!id && options?.enabled !== false,
    staleTime: 1000 * 60 * 30,
    retry: false,
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRCategories(processGroup?: string) {
  return useQuery({
    queryKey: [...mhrKeys.all, 'categories', processGroup ?? null],
    queryFn: () => mhrApi.getCategories(processGroup),
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRCategoriesWithClass(processGroup?: string) {
  return useQuery({
    queryKey: [...mhrKeys.all, 'categories-with-class', processGroup ?? null],
    queryFn: () => mhrApi.getCategoriesWithClass(processGroup),
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRProcessGroups() {
  return useQuery({
    queryKey: [...mhrKeys.all, 'process-groups'],
    queryFn: () => mhrApi.getProcessGroups(),
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    throwOnError: false,
    select: (data) => data ?? [],
  });
}

export function useMHRLocations() {
  return useQuery({
    queryKey: [...mhrKeys.all, 'locations'],
    queryFn: () => mhrApi.getLocations(),
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    throwOnError: false,
    select: (data) => data ?? [],
  });
}

export function useMHRManufacturerCountries() {
  return useQuery({
    queryKey: [...mhrKeys.all, 'manufacturer-countries'],
    queryFn: () => mhrApi.getManufacturerCountries(),
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRWageGrades() {
  return useQuery({
    queryKey: [...mhrKeys.all, 'wage-grades'],
    queryFn: () => mhrApi.getWageGrades(),
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRRegions(location: string) {
  return useQuery({
    queryKey: [...mhrKeys.all, 'regions', location],
    queryFn: () => mhrApi.getRegions(location),
    enabled: !!location,
    staleTime: 1000 * 60 * 30,
    retry: false,
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRRegionRates(location: string, region: string | null | undefined) {
  return useQuery({
    queryKey: [...mhrKeys.all, 'region-rates', location, region ?? ''],
    queryFn: () => mhrApi.getRegionRates(location, region ?? ''),
    enabled: !!location && !!region,
    staleTime: 1000 * 60 * 5,
    retry: false,
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useMHRRateBasis(id: string | null, region: string | null | undefined) {
  return useQuery({
    queryKey: [...mhrKeys.all, 'rate-basis', id ?? '', region ?? ''],
    queryFn: () => mhrApi.getRateBasis(id ?? '', region),
    enabled: !!id,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
}

export function useCreateMHR() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateMHRData) => mhrApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: mhrKeys.lists() });
      toast.success('MHR record created successfully');
    },
    onError: (error: ApiError) => {
      if (error.status === 400) {
        toast.error('Please check all MHR record details are filled out correctly.');
      } else if (error.status === 409) {
        toast.error('An MHR record with this identifier already exists.');
      } else if (error.status === 403) {
        toast.error('You do not have permission to create MHR records.');
      } else if (error.status === 422) {
        toast.error('Please ensure all rates and time values are valid.');
      } else {
        toast.error('Unable to create MHR record. Please try again or contact support.');
      }
    },
  });
}

type UpdateMHRVariables = {
  id: string;
  data: UpdateMHRData;
  silent?: boolean;
};

type UpdateMHRContext = {
  previousLists: Array<[readonly unknown[], MHRListResponse | undefined]>;
  previousDetail: MHRRecord | undefined;
};

export function useUpdateMHR() {
  const queryClient = useQueryClient();

  return useMutation<MHRRecord, ApiError, UpdateMHRVariables, UpdateMHRContext>({
    mutationFn: ({ id, data }) => mhrApi.update(id, data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: mhrKeys.lists() });
      await queryClient.cancelQueries({ queryKey: mhrKeys.detail(id) });

      const previousLists = queryClient.getQueriesData<MHRListResponse>({
        queryKey: mhrKeys.lists(),
      });
      const previousDetail = queryClient.getQueryData<MHRRecord>(mhrKeys.detail(id));

      queryClient.setQueriesData<MHRListResponse | undefined>(
        { queryKey: mhrKeys.lists() },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            records: old.records.map((r) => (r.id === id ? { ...r, ...data } : r)),
          };
        },
      );
      if (previousDetail) {
        queryClient.setQueryData<MHRRecord>(mhrKeys.detail(id), {
          ...previousDetail,
          ...data,
        });
      }

      return { previousLists, previousDetail };
    },
    onError: (error, variables, context) => {
      context?.previousLists.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
      if (context?.previousDetail) {
        queryClient.setQueryData(mhrKeys.detail(variables.id), context.previousDetail);
      }
      if (variables.silent) {
        toast.error('Change reverted — could not save to the server.');
        return;
      }
      if (error.status === 400) {
        toast.error('Please check that all MHR record information is valid.');
      } else if (error.status === 404) {
        toast.error('This MHR record no longer exists. It may have been deleted.');
      } else if (error.status === 409) {
        toast.error(
          'Another user is editing this MHR record. Please refresh and try again.',
        );
      } else if (error.status === 403) {
        toast.error('You do not have permission to edit this MHR record.');
      } else if (error.status === 422) {
        toast.error('Please ensure all rates and time values are valid.');
      } else {
        toast.error('Unable to update MHR record. Please try again or contact support.');
      }
    },
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: mhrKeys.lists() });
      queryClient.invalidateQueries({ queryKey: mhrKeys.detail(variables.id) });
    },
    onSuccess: (_data, variables) => {
      if (!variables.silent) toast.success('MHR record updated successfully');
    },
  });
}

export function useDeleteMHR() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => mhrApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: mhrKeys.lists() });
      toast.success('MHR record deleted successfully');
    },
    onError: (error: ApiError) => {
      if (error.status === 404) {
        toast.error('This MHR record has already been deleted.');
      } else if (error.status === 409) {
        toast.error(
          'Cannot delete MHR record because it is being used in process calculations.',
        );
      } else if (error.status === 403) {
        toast.error('You do not have permission to delete this MHR record.');
      } else {
        toast.error('Unable to delete MHR record. Please try again or contact support.');
      }
    },
  });
}

export function useImportMHRFromExcel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => mhrApi.importFromExcel(file),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: mhrKeys.lists() });
      if (result.imported > 0) {
        toast.success(`MHR: ${result.imported} imported, ${result.skipped} skipped`);
      } else if (result.errors?.length) {
        toast.error(`Import failed: ${result.errors[0]}`);
      } else if (result.skipped > 0) {
        toast.info(
          `MHR: all ${result.skipped} records already exist — nothing new imported`,
        );
      } else {
        toast.warning(
          'MHR: 0 records imported — file may be empty or format not recognised',
        );
      }
    },
    onError: () => {
      toast.error('Failed to import MHR records from Excel');
    },
  });
}
