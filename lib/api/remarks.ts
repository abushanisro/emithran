import { apiClient } from './client';

export interface Remark {
  id: string;
  lotId: string;
  title: string;
  description?: string;
  remarkType:
    'DELAY' | 'QUALITY' | 'SUGGESTION' | 'SAFETY' | 'PROCESS' | 'MATERIAL' | 'OTHER';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  appliesTo: 'LOT' | 'PROCESS' | 'SUBTASK' | 'BOM_PART';
  processId?: string;
  subtaskId?: string;
  bomPartId?: string;
  contextReference?: string;
  createdBy: string;
  assignedTo?: string;
  reportedDate: string;
  dueDate?: string;
  resolvedDate?: string;
  resolutionNotes?: string;
  impactLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  estimatedDelayHours: number;
  actualDelayHours: number;
  tags: string[];
  attachments: any[];
  createdAt: string;
  updatedAt: string;
  commentsCount?: number;
}

export interface CreateRemarkRequest {
  lot_id: string;
  bom_part_id?: string | null;
  type: 'remark' | 'issue' | 'quality_check' | 'delay' | 'material_shortage';
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  assigned_to?: string | null;
  due_date?: string | null;
}

export interface UpdateRemarkRequest {
  title?: string;
  description?: string;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status?: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  assignedTo?: string | null;
  dueDate?: string | null;
  resolutionNotes?: string | null;
}

export interface RemarkResponseDto {
  data: Remark[];
  total?: number;
  page?: number;
  limit?: number;
}

export const RemarksApi = {
  getRemarksByLot: async (lotId: string): Promise<Remark[]> => {
    return apiClient.get(`/remarks/lot/${lotId}`);
  },

  createRemark: async (data: CreateRemarkRequest): Promise<Remark> => {
    return apiClient.post('/remarks', data);
  },

  updateRemark: async (remarkId: string, data: UpdateRemarkRequest): Promise<Remark> => {
    return apiClient.put(`/remarks/${remarkId}`, data);
  },

  deleteRemark: async (remarkId: string): Promise<void> => {
    return apiClient.delete(`/remarks/${remarkId}`);
  },
};
