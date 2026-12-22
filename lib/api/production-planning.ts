import { apiClient } from './client';

export const productionPlanningApi = {
  updateProductionLotDates: async (
    lotId: string,
    dateData: {
      plannedStartDate?: string;
      plannedEndDate?: string;
    },
  ) => {
    return apiClient.put(`/production-lots/${lotId}`, dateData, {
      timeout: 20000,
    });
  },

  getProcessesByLot: async (lotId: string, _useCache: boolean = true) => {
    return apiClient.get(`/production-processes/lot/${lotId}`);
  },

  getProductionLotById: async (lotId: string, _useCache: boolean = true) => {
    return apiClient.get(`/production-lots/${lotId}`);
  },

  prefetchLotData: async (lotId: string) => {
    Promise.all([
      productionPlanningApi.getProductionLotById(lotId),
      productionPlanningApi.getProcessesByLot(lotId),
    ]).catch(() => {});
  },

  batchUpdateLotDates: async (
    updates: Array<{
      lotId: string;
      dateData: {
        plannedStartDate?: string;
        plannedEndDate?: string;
      };
    }>,
  ) => {
    const BATCH_SIZE = 3;
    const results = [];

    for (let i = 0; i < updates.length; i += BATCH_SIZE) {
      const batch = updates.slice(i, i + BATCH_SIZE);
      const batchPromises = batch.map((update) =>
        productionPlanningApi.updateProductionLotDates(update.lotId, update.dateData),
      );

      const batchResults = await Promise.allSettled(batchPromises);
      results.push(...batchResults);

      if (i + BATCH_SIZE < updates.length) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    return results;
  },

  clearCache: () => {
    // No-op: handled by React Query
  },

  getCacheStats: () => {
    return { size: 0, keys: [] };
  },

  updateLotStatus: async (lotId: string, status: string) => {
    return apiClient.put(`/production-lots/${lotId}`, { status });
  },
};
