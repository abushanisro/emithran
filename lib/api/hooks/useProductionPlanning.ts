import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../client';

export interface ProductionLot {
  id: string;
  bomId: string;
  lotNumber: string;
  productionQuantity: number;
  status:
    | 'planned'
    | 'materials_ordered'
    | 'in_production'
    | 'completed'
    | 'cancelled'
    | 'on_hold';
  plannedStartDate: string;
  plannedEndDate: string;
  actualStartDate?: string;
  actualEndDate?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  lotType: 'standard' | 'prototype' | 'rework' | 'urgent';
  totalMaterialCost: number;
  totalProcessCost: number;
  totalEstimatedCost: number;
  remarks?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  bom?: {
    id: string;
    name: string;
    version: string;
  };
  vendorAssignments?: VendorAssignment[];
  processes?: ProductionProcess[];
}

export interface VendorAssignment {
  id: string;
  productionLotId: string;
  bomItemId: string;
  vendorId: string;
  requiredQuantity: number;
  unitCost: number;
  totalCost: number;
  deliveryStatus:
    'pending' | 'ordered' | 'confirmed' | 'shipped' | 'delivered' | 'delayed';
  expectedDeliveryDate?: string;
  actualDeliveryDate?: string;
  qualityStatus: 'pending' | 'inspected' | 'approved' | 'rejected' | 'rework_required';
  remarks?: string;
  bomItem?: {
    id: string;
    partNumber: string;
    description: string;
  };
  vendor?: {
    id: string;
    companyName: string;
    contactEmail: string;
  };
}

export interface ProductionProcess {
  id: string;
  productionLotId: string;
  processId: string;
  processSequence: number;
  processName: string;
  description?: string;
  plannedStartDate: string;
  plannedEndDate: string;
  actualStartDate?: string;
  actualEndDate?: string;
  assignedDepartment?: string;
  responsiblePerson?: string;
  status: 'pending' | 'ready' | 'in_progress' | 'completed' | 'on_hold' | 'cancelled';
  completionPercentage: number;
  qualityCheckRequired: boolean;
  qualityStatus: 'pending' | 'in_progress' | 'passed' | 'failed' | 'rework_required';
  remarks?: string;
  subtasks?: ProcessSubtask[];
}

export interface ProcessSubtask {
  id: string;
  productionProcessId: string;
  taskName: string;
  description?: string;
  taskSequence: number;
  estimatedDurationHours: number;
  actualDurationHours?: number;
  assignedOperator?: string;
  skillRequirement?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed';
  qualityCheckRequired: boolean;
  qualityCheckPassed?: boolean;
  startedAt?: string;
  completedAt?: string;
  remarks?: string;
}

const productionPlanningApi = {
  getProductionLots: (filters?: {
    status?: string;
    bomId?: string;
    priority?: string;
    projectId?: string;
  }) =>
    apiClient.get('/production-lots', {
      ...(filters !== undefined ? { params: filters } : {}),
    }),

  getProductionLotById: (id: string) => apiClient.get(`/production-lots/${id}`),

  createProductionLot: (data: any) => apiClient.post('/production-lots', data),

  updateProductionLot: (id: string, data: any) =>
    apiClient.put(`/production-lots/${id}`, data),

  deleteProductionLot: (id: string) => apiClient.delete(`/production-lots/${id}`),

  getVendorAssignments: (lotId: string) =>
    apiClient.get(`/production-lots/${lotId}/vendor-assignments`),

  createVendorAssignment: (lotId: string, data: any) =>
    apiClient.post(`/production-lots/${lotId}/vendor-assignments`, data),

  getProductionProcesses: (lotId: string, filters?: { status?: string }) =>
    apiClient.get(`/production-lots/${lotId}/processes`, {
      ...(filters !== undefined ? { params: filters } : {}),
    }),

  createProductionProcess: (lotId: string, data: any) =>
    apiClient.post(`/production-lots/${lotId}/processes`, data),

  createProcessSubtask: (processId: string, data: any) =>
    apiClient.post(`/production-processes/${processId}/subtasks`, data),

  updateProcessSubtask: (id: string, data: any) =>
    apiClient.put(`/production-subtasks/${id}`, data),

  deleteProcessSubtask: (id: string) => apiClient.delete(`/production-subtasks/${id}`),

  getDailyProductionEntries: (
    lotId: string,
    filters?: { startDate?: string; endDate?: string; entryType?: string },
  ) =>
    apiClient.get(`/production-lots/${lotId}/production-entries`, {
      ...(filters !== undefined ? { params: filters } : {}),
    }),

  createDailyProductionEntry: (lotId: string, data: any) =>
    apiClient.post(`/production-lots/${lotId}/production-entries`, data),

  updateDailyProductionEntry: (id: string, data: any) =>
    apiClient.put(`/production-entries/${id}`, data),

  getDashboardData: (filters?: { startDate?: string; endDate?: string }) =>
    apiClient.get('/production-lots/dashboard', {
      ...(filters !== undefined ? { params: filters } : {}),
    }),
};

export const PRODUCTION_PLANNING_QUERY_KEYS = {
  all: ['production-planning'] as const,
  lots: () => [...PRODUCTION_PLANNING_QUERY_KEYS.all, 'lots'] as const,
  lot: (id: string) => [...PRODUCTION_PLANNING_QUERY_KEYS.lots(), id] as const,
  lotVendorAssignments: (lotId: string) =>
    [...PRODUCTION_PLANNING_QUERY_KEYS.lot(lotId), 'vendor-assignments'] as const,
  lotProcesses: (lotId: string) =>
    [...PRODUCTION_PLANNING_QUERY_KEYS.lot(lotId), 'processes'] as const,
  processSubtasks: (processId: string) =>
    [...PRODUCTION_PLANNING_QUERY_KEYS.all, 'process-subtasks', processId] as const,
  lotProductionEntries: (lotId: string) =>
    [...PRODUCTION_PLANNING_QUERY_KEYS.lot(lotId), 'production-entries'] as const,
  lotSummary: (lotId: string) =>
    [...PRODUCTION_PLANNING_QUERY_KEYS.lot(lotId), 'summary'] as const,
  dashboard: () => [...PRODUCTION_PLANNING_QUERY_KEYS.all, 'dashboard'] as const,
  gantt: (lotId: string) =>
    [...PRODUCTION_PLANNING_QUERY_KEYS.lot(lotId), 'gantt'] as const,
};

export function useProductionLots(filters?: {
  status?: string;
  bomId?: string;
  priority?: string;
  projectId?: string;
}) {
  return useQuery({
    queryKey: [...PRODUCTION_PLANNING_QUERY_KEYS.lots(), filters],
    queryFn: () => productionPlanningApi.getProductionLots(filters),
    select: (data) => {
      const result = data.data || [];

      return result;
    },
  });
}

export function useCreateProductionLot() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: productionPlanningApi.createProductionLot,
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: PRODUCTION_PLANNING_QUERY_KEYS.lots(),
        exact: false,
      });
      queryClient.invalidateQueries({
        queryKey: PRODUCTION_PLANNING_QUERY_KEYS.dashboard(),
        exact: false,
      });
    },
  });
}

export function useDeleteProductionLot() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: productionPlanningApi.deleteProductionLot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PRODUCTION_PLANNING_QUERY_KEYS.lots() });
    },
  });
}

export function useProductionProcesses(lotId?: string, filters?: { status?: string }) {
  return useQuery({
    queryKey: [...PRODUCTION_PLANNING_QUERY_KEYS.lotProcesses(lotId!), filters],
    queryFn: () => productionPlanningApi.getProductionProcesses(lotId!, filters),
    enabled: !!lotId,
    staleTime: 3 * 60 * 1000,
    select: (data: any) => (data as any)?.data ?? data,
  });
}

export function useCreateProductionProcess() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ lotId, data }: { lotId: string; data: any }) =>
      productionPlanningApi.createProductionProcess(lotId, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: PRODUCTION_PLANNING_QUERY_KEYS.lotProcesses(variables.lotId),
      });
    },
  });
}

export function useCreateProcessSubtask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ processId, data }: { processId: string; data: any }) =>
      productionPlanningApi.createProcessSubtask(processId, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: PRODUCTION_PLANNING_QUERY_KEYS.processSubtasks(variables.processId),
      });
    },
  });
}

export function useUpdateProcessSubtask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; lotId: string; data: any }) =>
      productionPlanningApi.updateProcessSubtask(id, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: PRODUCTION_PLANNING_QUERY_KEYS.lotProcesses(variables.lotId),
        exact: false,
      });
    },
  });
}

export function useDeleteProcessSubtask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id }: { id: string; lotId: string }) =>
      productionPlanningApi.deleteProcessSubtask(id),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: PRODUCTION_PLANNING_QUERY_KEYS.lotProcesses(variables.lotId),
        exact: false,
      });
    },
  });
}

export function useProductionDashboard(filters?: {
  startDate?: string;
  endDate?: string;
}) {
  return useQuery({
    queryKey: [...PRODUCTION_PLANNING_QUERY_KEYS.dashboard(), filters],
    queryFn: () => productionPlanningApi.getDashboardData(filters),
    select: (data) => data.data?.data,
  });
}
