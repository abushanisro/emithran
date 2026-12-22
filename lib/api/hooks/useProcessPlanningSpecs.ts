import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../client';

export interface ProcessPlanningSpec {
  id: string;
  bomItemId: string;
  projectId: string;
  toleranceGrade: string;
  surfaceFinish: string;
  heatTreatment: string;
  hardness?: string;
  manufacturingMethod?: string;
  toolingRequired?: string;
  specialInstructions?: string;
  coatingSpecification?: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
  bomItemName?: string;
  partNumber?: string;
  bomItemDescription?: string;
  itemType?: string;
  material?: string;
  materialGrade?: string;
}

export interface CreateProcessPlanningSpecDto {
  bomItemId: string;
  projectId: string;
  toleranceGrade?: string;
  surfaceFinish?: string;
  heatTreatment?: string;
  hardness?: string;
  manufacturingMethod?: string;
  toolingRequired?: string;
  specialInstructions?: string;
  coatingSpecification?: string;
}

export function useProcessPlanningSpecsByBomItem(bomItemId?: string) {
  return useQuery({
    queryKey: ['process-planning-specs', 'bom-item', bomItemId],
    queryFn: async (): Promise<ProcessPlanningSpec | null> => {
      if (!bomItemId) return null;

      try {
        const response = await apiClient.get<ProcessPlanningSpec>(
          `/bom-items/${bomItemId}/process-specifications`,
        );
        return response;
      } catch (error: any) {
        if (error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    enabled: !!bomItemId,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
}
