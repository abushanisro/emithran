import { apiClient } from './client';

export type BOMItem = {
  id: string;
  bomId: string;
  materialId: string;
  partNumber: string;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  referenceDesignator?: string;
  notes?: string;
  level: number;
  position: number;
  unitCost?: number;
  extendedCost?: number;
};

export type BOM = {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  status: 'draft' | 'approved' | 'released' | 'obsolete';
  totalItems: number;
  totalCost?: number;
  totalCostCurrency?: string;
  createdBy: string;
  approvedBy?: string;
  approvedAt?: string;
  createdAt: string;
  updatedAt: string;
  items?: BOMItem[];
};

export type CreateBOMData = {
  projectId: string;
  name: string;
  description?: string;
  status?: BOM['status'];
};

export type UpdateBOMData = Partial<Omit<CreateBOMData, 'projectId'>>;

export type BOMQuery = {
  projectId?: string;
  status?: BOM['status'];
  search?: string;
  page?: number;
  limit?: number;
};

export type BOMsResponse = {
  boms: BOM[];
  total: number;
  page: number;
  limit: number;
};

export const bomApi = {
  getAll: async (query?: BOMQuery): Promise<BOMsResponse> => {
    const params = new URLSearchParams();
    if (query?.projectId) params.append('projectId', query.projectId);
    if (query?.status) params.append('status', query.status);
    if (query?.search) params.append('search', query.search);
    if (query?.page) params.append('page', query.page.toString());
    if (query?.limit) params.append('limit', query.limit.toString());

    const queryString = params.toString();
    return apiClient.get<BOMsResponse>(`/boms${queryString ? `?${queryString}` : ''}`);
  },

  getById: async (id: string, includeItems = true): Promise<BOM> => {
    return apiClient.get<BOM>(`/boms/${id}${includeItems ? '?includeItems=true' : ''}`);
  },

  create: async (data: CreateBOMData): Promise<BOM> => {
    return apiClient.post<BOM>('/boms', data) as Promise<BOM>;
  },

  update: async (id: string, data: UpdateBOMData): Promise<BOM> => {
    return apiClient.put<BOM>(`/boms/${id}`, data) as Promise<BOM>;
  },

  delete: async (id: string): Promise<void> => {
    return apiClient.delete(`/boms/${id}`) as Promise<void>;
  },
};
