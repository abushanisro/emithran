import { apiClient } from './client';

export const bomItemsApi = {
  getFileUrl: async (
    bomItemId: string,
    fileType: '3d' | '2d',
  ): Promise<{ success: boolean; url: string }> => {
    const response = await apiClient.get<{ success: boolean; url: string }>(
      `/bom-items/${bomItemId}/file-url/${fileType}`,
    );
    return response;
  },
};
