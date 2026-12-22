import { apiClient } from './client';

export type EvaluationStatus =
  'draft' | 'in_progress' | 'completed' | 'approved' | 'archived';

export type RecommendationStatus =
  'recommended' | 'conditional' | 'not_recommended' | 'pending';

export type SupplierEvaluation = {
  id: string;
  userId: string;
  vendorId: string;
  vendorName: string;
  projectId?: string;
  bomItemId?: string;
  processId: string;
  processName: string;

  materialAvailabilityScore: number;
  equipmentCapabilityScore: number;
  processFeasibilityScore: number;
  qualityCertificationScore: number;
  financialStabilityScore: number;
  capacityScore: number;
  leadTimeScore: number;

  technicalTotalScore: number;
  technicalMaxScore: number;
  technicalPercentage: number;

  quotedCost?: number;
  marketAverageCost?: number;
  costCompetitivenessScore?: number;
  vendorRatingScore?: number;
  overallWeightedScore?: number;

  status: EvaluationStatus;
  evaluationRound: number;
  evaluatorNotes?: string;
  recommendationStatus?: RecommendationStatus;

  isFrozen: boolean;
  approvedAt?: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
};

export type SupplierEvaluationQuery = {
  vendorId?: string;
  projectId?: string;
  bomItemId?: string;
  processId?: string;
  status?: EvaluationStatus;
  recommendationStatus?: RecommendationStatus;
  isFrozen?: boolean;
  evaluationRound?: number;
};

export async function getSupplierEvaluations(
  query?: SupplierEvaluationQuery,
): Promise<SupplierEvaluation[]> {
  const response = await apiClient.get<SupplierEvaluation[]>('/supplier-evaluations', {
    ...(query !== undefined ? { params: query } : {}),
  });
  return response || [];
}
