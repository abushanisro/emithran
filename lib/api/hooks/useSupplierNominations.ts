import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuthEnabledWith } from './useAuthEnabled';
import {
  createSupplierNomination,
  getSupplierNominationsByProject,
  getSupplierNomination,
  updateVendorEvaluation,
  updateEvaluationScores,
  addVendorsToNomination,
  completeSupplierNomination,
  deleteSupplierNomination,
  updateSupplierNomination,
  type SupplierNomination,
  type SupplierNominationSummary,
  type CreateSupplierNominationData,
  type UpdateVendorEvaluationData,
  type CreateEvaluationScoreData,
} from '../supplier-nominations';

export const supplierNominationKeys = {
  all: ['supplier-nominations'] as const,
  lists: () => [...supplierNominationKeys.all, 'list'] as const,
  list: (projectId?: string) => [...supplierNominationKeys.lists(), projectId] as const,
  details: () => [...supplierNominationKeys.all, 'detail'] as const,
  detail: (id: string) => [...supplierNominationKeys.details(), id] as const,
  evaluationData: (evaluationId: string, section: string = '') =>
    ['evaluation-data', evaluationId, section] as const,
};

export function useSupplierNominations(projectId: string) {
  return useQuery({
    queryKey: supplierNominationKeys.list(projectId),
    queryFn: () => getSupplierNominationsByProject(projectId),
    enabled: useAuthEnabledWith(!!projectId),
    staleTime: 1 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useSupplierNomination(nominationId: string) {
  return useQuery({
    queryKey: supplierNominationKeys.detail(nominationId),
    queryFn: () => getSupplierNomination(nominationId),
    enabled: useAuthEnabledWith(!!nominationId && nominationId !== ''),
    staleTime: 0,
    retry: 1,
  });
}

export function useCreateSupplierNomination() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateSupplierNominationData) => createSupplierNomination(data),
    onSuccess: (_newNomination, variables) => {
      const projectId = variables.projectId;

      queryClient.invalidateQueries({
        queryKey: supplierNominationKeys.list(projectId),
      });

      toast.success('Supplier nomination created successfully');
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to create supplier nomination');
    },
  });
}

export function useUpdateVendorEvaluation(nominationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      evaluationId,
      data,
    }: {
      evaluationId: string;
      data: UpdateVendorEvaluationData;
    }) => updateVendorEvaluation(evaluationId, data),
    onSuccess: (updatedEvaluation, variables) => {
      queryClient.setQueryData(
        supplierNominationKeys.detail(nominationId),
        (old: SupplierNomination | undefined) => {
          if (!old) return old;

          const updatedEvaluations = old.vendorEvaluations.map((evaluation) =>
            evaluation.id === variables.evaluationId ? updatedEvaluation : evaluation,
          );

          return {
            ...old,
            vendorEvaluations: updatedEvaluations,
            updatedAt: new Date(),
          };
        },
      );

      queryClient.invalidateQueries({
        queryKey: supplierNominationKeys.lists(),
      });

      queryClient.invalidateQueries({
        queryKey: supplierNominationKeys.detail(nominationId),
      });

      queryClient.refetchQueries({
        queryKey: supplierNominationKeys.detail(nominationId),
      });

      toast.success('Vendor evaluation updated successfully');
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to update vendor evaluation');
    },
  });
}

export function useUpdateEvaluationScores(nominationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      evaluationId,
      scores,
    }: {
      evaluationId: string;
      scores: CreateEvaluationScoreData[];
    }) => updateEvaluationScores(evaluationId, scores),
    onSuccess: (updatedScores, variables) => {
      queryClient.setQueryData(
        supplierNominationKeys.detail(nominationId),
        (old: SupplierNomination | undefined) => {
          if (!old) return old;

          const updatedEvaluations = old.vendorEvaluations.map((evaluation) => {
            if (evaluation.id === variables.evaluationId) {
              return {
                ...evaluation,
                scores: updatedScores,
                updatedAt: new Date(),
              };
            }
            return evaluation;
          });

          return {
            ...old,
            vendorEvaluations: updatedEvaluations,
            updatedAt: new Date(),
          };
        },
      );

      toast.success('Evaluation scores updated successfully');
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to update evaluation scores');
    },
  });
}

export function useAddVendorsToNomination(nominationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (vendorIds: string[]) => addVendorsToNomination(nominationId, vendorIds),
    onSuccess: (newEvaluations) => {
      const existingNomination = queryClient.getQueryData<SupplierNomination>(
        supplierNominationKeys.detail(nominationId),
      );
      const projectId = existingNomination?.projectId || '';

      queryClient.setQueryData(
        supplierNominationKeys.detail(nominationId),
        (old: SupplierNomination | undefined) => {
          if (!old) return old;

          return {
            ...old,
            vendorEvaluations: [...old.vendorEvaluations, ...newEvaluations],
            updatedAt: new Date(),
          };
        },
      );

      queryClient.setQueryData(
        supplierNominationKeys.list(projectId),
        (oldList: SupplierNominationSummary[] | undefined) => {
          if (!oldList || !projectId) return oldList;

          return oldList.map((summary) =>
            summary.id === nominationId
              ? { ...summary, vendorCount: summary.vendorCount + newEvaluations.length }
              : summary,
          );
        },
      );

      toast.success(`${newEvaluations.length} vendor(s) added to nomination`);
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to add vendors to nomination');
    },
  });
}

export function useCompleteSupplierNomination() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (nominationId: string) => completeSupplierNomination(nominationId),
    onSuccess: (completedNomination) => {
      queryClient.setQueryData(
        supplierNominationKeys.detail(completedNomination.id),
        completedNomination,
      );

      queryClient.setQueryData(
        supplierNominationKeys.list(completedNomination.projectId),
        (old: SupplierNominationSummary[] | undefined) => {
          if (!old) return old;

          return old.map((summary) =>
            summary.id === completedNomination.id
              ? {
                  ...summary,
                  status: completedNomination.status,
                  completionPercentage: 100,
                }
              : summary,
          );
        },
      );

      toast.success('Supplier nomination completed successfully');
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to complete nomination');
    },
  });
}

export function useDeleteSupplierNomination() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (nominationId: string) => deleteSupplierNomination(nominationId),
    onSuccess: (_, nominationId) => {
      queryClient.removeQueries({
        queryKey: supplierNominationKeys.detail(nominationId),
      });
      queryClient.invalidateQueries({ queryKey: supplierNominationKeys.lists() });

      toast.success('Supplier nomination deleted successfully');
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to delete nomination');
    },
  });
}

export function useUpdateSupplierNomination() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      nominationId,
      data,
    }: {
      nominationId: string;
      data: Partial<
        Pick<
          CreateSupplierNominationData,
          'nominationName' | 'description' | 'nominationType'
        >
      >;
    }) => updateSupplierNomination(nominationId, data),
    onSuccess: (updatedNomination) => {
      queryClient.setQueryData(
        supplierNominationKeys.detail(updatedNomination.id),
        updatedNomination,
      );

      queryClient.setQueryData(
        supplierNominationKeys.list(updatedNomination.projectId),
        (old: SupplierNominationSummary[] | undefined) => {
          if (!old) return old;

          return old.map((summary) =>
            summary.id === updatedNomination.id
              ? {
                  ...summary,
                  nominationName: updatedNomination.nominationName,
                  nominationType: updatedNomination.nominationType,
                }
              : summary,
          );
        },
      );

      toast.success('Supplier nomination updated successfully');
    },
    onError: (error: any) => {
      toast.error(error.message || 'Failed to update nomination');
    },
  });
}
