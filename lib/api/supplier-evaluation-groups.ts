import { apiClient } from './client';

export type BomItemForEvaluation = {
  id: string;
  bomId?: string;
  name: string;
  partNumber?: string;
  material?: string;
  quantity: number;
};

export type ProcessForEvaluation = {
  id: string;
  name: string;
  processGroup: string;
  type: 'manufacturing' | 'service';
  isPredefined: boolean;
};

export type SupplierEvaluationGroup = {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  notes?: string;
  status: 'draft' | 'active' | 'completed' | 'archived';
  createdAt: string;
  updatedAt: string;
  bomItems: BomItemForEvaluation[];
  processes: ProcessForEvaluation[];
};

export type SupplierEvaluationGroupSummary = {
  id: string;
  projectId: string;
  projectName?: string;
  name: string;
  description?: string;
  notes?: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  bomItemsCount: number;
  processesCount: number;
};

export type CreateSupplierEvaluationGroupData = {
  projectId: string;
  name: string;
  description?: string;
  notes?: string;
  bomItems: BomItemForEvaluation[];
  processes: ProcessForEvaluation[];
};

export type UpdateSupplierEvaluationGroupData = {
  name?: string;
  description?: string;
  notes?: string;
  status?: 'draft' | 'active' | 'completed' | 'archived';
  bomItems?: BomItemForEvaluation[];
  processes?: ProcessForEvaluation[];
};

export async function createSupplierEvaluationGroup(
  data: CreateSupplierEvaluationGroupData,
): Promise<SupplierEvaluationGroup> {
  const response = await apiClient.post<SupplierEvaluationGroup>(
    '/supplier-evaluation-groups',
    data,
  );
  return response;
}

export async function getAllSupplierEvaluationGroups(): Promise<
  SupplierEvaluationGroupSummary[]
> {
  const response = await apiClient.get<SupplierEvaluationGroupSummary[]>(
    '/supplier-evaluation-groups',
  );
  return response || [];
}

export async function getSupplierEvaluationGroupsByProject(
  projectId: string,
): Promise<SupplierEvaluationGroupSummary[]> {
  const response = await apiClient.get<SupplierEvaluationGroupSummary[]>(
    `/supplier-evaluation-groups/project/${projectId}`,
  );
  return response || [];
}

export async function getSupplierEvaluationGroup(
  groupId: string,
): Promise<SupplierEvaluationGroup> {
  const response = await apiClient.get<SupplierEvaluationGroup>(
    `/supplier-evaluation-groups/${groupId}`,
  );
  return response;
}

export async function updateSupplierEvaluationGroup(
  groupId: string,
  data: UpdateSupplierEvaluationGroupData,
): Promise<SupplierEvaluationGroup> {
  const response = await apiClient.patch<SupplierEvaluationGroup>(
    `/supplier-evaluation-groups/${groupId}`,
    data,
  );
  return response;
}

export async function validateSupplierEvaluationGroupDeletion(groupId: string): Promise<{
  canDelete: boolean;
  warnings: string[];
  blockers: string[];
  impactSummary: Array<{ label: string; count: number }>;
}> {
  const response = await apiClient.get(
    `/supplier-evaluation-groups/${groupId}/deletion-check`,
  );
  return response;
}

export async function deleteSupplierEvaluationGroup(groupId: string): Promise<void> {
  await apiClient.delete(`/supplier-evaluation-groups/${groupId}`);
}
