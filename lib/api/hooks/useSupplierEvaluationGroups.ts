import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createSupplierEvaluationGroup,
  getAllSupplierEvaluationGroups,
  getSupplierEvaluationGroupsByProject,
  getSupplierEvaluationGroup,
  updateSupplierEvaluationGroup,
  type CreateSupplierEvaluationGroupData,
  type UpdateSupplierEvaluationGroupData,
} from '../supplier-evaluation-groups';

export function useAllSupplierEvaluationGroups() {
  return useQuery({
    queryKey: ['supplier-evaluation-groups', 'all'],
    queryFn: () => getAllSupplierEvaluationGroups(),
    staleTime: 5 * 60 * 1000,
    retry: 1,
    retryDelay: 1000,
  });
}

export function useSupplierEvaluationGroups(projectId: string | undefined) {
  return useQuery({
    queryKey: ['supplier-evaluation-groups', 'project', projectId],
    queryFn: () =>
      projectId ? getSupplierEvaluationGroupsByProject(projectId) : Promise.resolve([]),
    enabled: !!projectId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useSupplierEvaluationGroup(groupId: string | undefined) {
  return useQuery({
    queryKey: ['supplier-evaluation-groups', groupId],
    queryFn: () =>
      groupId ? getSupplierEvaluationGroup(groupId) : Promise.resolve(null),
    enabled: !!groupId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreateSupplierEvaluationGroup() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateSupplierEvaluationGroupData) =>
      createSupplierEvaluationGroup(data),
    onSuccess: (newGroup) => {
      queryClient.invalidateQueries({
        queryKey: ['supplier-evaluation-groups', 'project', newGroup.projectId],
      });

      queryClient.setQueryData(['supplier-evaluation-groups', newGroup.id], newGroup);

      queryClient.setQueryData(
        ['supplier-evaluation-groups', 'project', newGroup.projectId, 'latest'],
        newGroup,
      );
    },
  });
}

export function useUpdateSupplierEvaluationGroup() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      groupId,
      data,
    }: {
      groupId: string;
      data: UpdateSupplierEvaluationGroupData;
    }) => updateSupplierEvaluationGroup(groupId, data),
    onSuccess: (updatedGroup) => {
      queryClient.setQueryData(
        ['supplier-evaluation-groups', updatedGroup.id],
        updatedGroup,
      );

      queryClient.invalidateQueries({
        queryKey: ['supplier-evaluation-groups', 'project', updatedGroup.projectId],
      });
    },
  });
}
