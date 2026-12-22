import { apiClient } from './client';

export interface CapabilityCriteria {
  id: string;
  criteriaId: string;
  criteriaName: string;
  maxScore: number;
  sortOrder: number;
  vendorScores: Record<string, number>;
}

export async function getCapabilityScores(
  nominationId: string,
): Promise<CapabilityCriteria[]> {
  const response = await apiClient.get(
    `/supplier-nominations/${nominationId}/capability-scores`,
  );
  return Array.isArray(response) ? response : [];
}

export async function initializeCapabilityScores(nominationId: string): Promise<void> {
  await apiClient.post(`/supplier-nominations/${nominationId}/capability-scores`);
}

async function updateCapabilityScore(
  nominationId: string,
  criteriaId: string,
  vendorId: string,
  score: number,
): Promise<void> {
  await apiClient.put(
    `/supplier-nominations/${nominationId}/capability-scores/${criteriaId}/${vendorId}`,
    {
      score,
    },
  );
}

export interface BatchCapabilityUpdate {
  criteriaId: string;
  vendorId: string;
  score: number;
}

export async function batchUpdateCapabilityScores(
  nominationId: string,
  updates: BatchCapabilityUpdate[],
): Promise<void> {
  try {
    await apiClient.put(`/supplier-nominations/${nominationId}/capability-scores`, {
      updates,
    });
  } catch (error) {
    const updatePromises = updates.map((update) =>
      updateCapabilityScore(
        nominationId,
        update.criteriaId,
        update.vendorId,
        update.score,
      ),
    );

    await Promise.all(updatePromises);
  }
}

export function transformCapabilityDataToTable(
  capabilityData: any[],
  vendors: Array<{ id: string; name: string }>,
) {
  if (!capabilityData || !Array.isArray(capabilityData) || capabilityData.length === 0) {
    return {
      suppliers: vendors.map((vendor) => vendor.name),
      criteria: [],
    };
  }

  return {
    suppliers: vendors.map((vendor) => vendor.name),
    criteria: capabilityData.map((criteria, index) => {
      const criteriaId =
        criteria.criteria_id || criteria.id || criteria.criteriaId || `criteria_${index}`;
      const criteriaName =
        criteria.criteria_name ||
        criteria.name ||
        criteria.criteriaName ||
        `Criteria ${index + 1}`;
      const maxScore = criteria.max_score || criteria.maxScore || criteria.score || 100;
      const vendorScores =
        criteria.vendor_scores || criteria.vendorScores || criteria.scores || {};

      return {
        id: criteriaId,
        name: criteriaName,
        maxScore: maxScore,
        scores: vendors.map((vendor) => {
          return vendorScores?.[vendor.id] || 0;
        }),
      };
    }),
  };
}
