import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiClient } from '../client';

export interface QualityInspection {
  id: string;
  name: string;
  description?: string;
  type: string;
  status: 'planned' | 'in_progress' | 'completed' | 'approved' | 'rejected';
  project_id: string;
  bom_id?: string;
  inspector?: string;
  planned_date?: string;
  actual_start_date?: string;
  actual_end_date?: string;
  selected_items?: any[];
  quality_standards?: any;
  checklist?: any[];
  overall_result?: 'pass' | 'fail' | 'conditional';
  notes?: string;
  approved_by?: string;
  approved_at?: string;
  rejected_by?: string;
  rejected_at?: string;
  rejection_reason?: string;
  created_at: string;
  updated_at: string;
  bomId?: string;
  selectedItems?: string[];
}

export interface CreateQualityInspectionRequest {
  name: string;
  description?: string;
  type: string;
  project_id: string;
  bom_id?: string;
  inspector?: string;
  planned_date?: string;
  selected_items?: any[];
  quality_standards?: any;
  checklist?: any[];
}

export interface InspectionResult {
  inspection_id: string;
  checklist_results: any[];
  overall_result: 'pass' | 'fail' | 'conditional';
  notes?: string;
  recommendations?: string;
  attachments?: any[];
}

export interface DetailedInspectionReport {
  inspectionId: string;
  balloonDrawing: {
    partName: string;
    material: string;
    surfaceTreatment?: string;
    drawingTitle: string;
    drawingSize: string;
    balloonAnnotations: Array<{
      id: string;
      number: number;
      x: number;
      y: number;
    }>;
  };
  finalInspectionReport: {
    companyName: string;
    revisionNumber?: string;
    inspectionDate: string;
    rawMaterial: string;
    inspectionBy: string;
    approvedBy?: string;
    generalRemarks?: string;
    status: 'draft' | 'release' | 'rejected';
  };
  inspectionTable: {
    samples: number;
    measurements: Array<{
      id: string;
      slNo: number;
      specification: string;
      nominal: number | null;
      plusTolerance: number | null;
      minusTolerance: number | null;
      method: string;
      sampleValues: Array<number | null>;
      remarks?: string;
    }>;
  };
}

const QUERY_KEYS = {
  inspections: (projectId?: string, filters?: any) => [
    'quality-inspections',
    projectId,
    filters,
  ],
  inspection: (id: string) => ['quality-inspection', id],
  inspectionResults: (id: string) => ['quality-inspection-results', id],
  dashboard: (projectId: string) => ['quality-dashboard', projectId],
  metrics: (projectId: string) => ['quality-metrics', projectId],
} as const;

export function useQualityInspections(
  projectId?: string,
  filters?: { status?: string; type?: string; inspector?: string },
) {
  return useQuery({
    queryKey: QUERY_KEYS.inspections(projectId, filters),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (projectId) params.append('projectId', projectId);
      if (filters?.status) params.append('status', filters.status);
      if (filters?.type) params.append('type', filters.type);
      if (filters?.inspector) params.append('inspector', filters.inspector);

      const response = await apiClient.get<QualityInspection[]>(
        `/quality-inspections?${params.toString()}`,
      );
      return response;
    },
    enabled: !!projectId,
    staleTime: 1000 * 60 * 2,
  });
}

export function useQualityInspection(id: string) {
  return useQuery({
    queryKey: QUERY_KEYS.inspection(id),
    queryFn: async () => {
      const response = await apiClient.get<QualityInspection>(
        `/quality-inspections/${id}`,
      );
      return response;
    },
    enabled: !!id,
    staleTime: 1000 * 60 * 2,
  });
}

export function useCreateQualityInspection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: CreateQualityInspectionRequest) => {
      const response = await apiClient.post<QualityInspection>(
        '/quality-inspections',
        data,
      );
      return response;
    },
    onSuccess: (_newInspection, variables) => {
      toast.success('Quality inspection created successfully');

      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.inspections(variables.project_id),
      });

      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.dashboard(variables.project_id),
      });
    },
    onError: (_error) => {
      toast.error('Failed to create quality inspection');
    },
  });
}

export function useUpdateQualityInspection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: Partial<CreateQualityInspectionRequest>;
    }) => {
      const response = await apiClient.put<QualityInspection>(
        `/quality-inspections/${id}`,
        data,
      );
      return response;
    },
    onSuccess: (updatedInspection) => {
      toast.success('Quality inspection updated successfully');

      queryClient.setQueryData(
        QUERY_KEYS.inspection(updatedInspection.id),
        updatedInspection,
      );

      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.inspections(updatedInspection.project_id),
      });
    },
    onError: (_error) => {
      toast.error('Failed to update quality inspection');
    },
  });
}

export function useSaveDetailedInspectionReport() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (report: DetailedInspectionReport) => {
      const response = await apiClient.post<DetailedInspectionReport>(
        `/quality-inspections/${report.inspectionId}/detailed-report`,
        report,
      );
      return response;
    },
    onSuccess: (savedReport) => {
      toast.success('Inspection report saved successfully');

      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.inspection(savedReport.inspectionId),
      });

      queryClient.invalidateQueries({
        queryKey: ['quality-inspections'],
      });
    },
    onError: (_error) => {
      toast.error('Failed to save inspection report');
    },
  });
}

function patchInspectionInLists(
  queryClient: ReturnType<typeof useQueryClient>,
  updated: QualityInspection,
) {
  queryClient.setQueriesData<any>(
    { queryKey: ['quality-inspections'], exact: false },
    (old: any) => {
      if (!old) return old;
      const list: QualityInspection[] = Array.isArray(old) ? old : (old?.data ?? []);
      const patched = list.map((item) => (item.id === updated.id ? updated : item));
      return Array.isArray(old) ? patched : { ...old, data: patched };
    },
  );
  queryClient.setQueryData(QUERY_KEYS.inspection(updated.id), updated);
}

export function useApproveQualityInspection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (inspectionId: string) => {
      const response = await apiClient.post<QualityInspection>(
        `/quality-inspections/${inspectionId}/approve`,
        {},
      );
      return response;
    },
    onSuccess: (updatedInspection) => {
      toast.success('Quality inspection approved successfully');
      patchInspectionInLists(queryClient, updatedInspection);
      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.dashboard(updatedInspection.project_id),
      });
    },
    onError: () => {
      toast.error('Failed to approve quality inspection');
    },
  });
}

export function useRejectQualityInspection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      inspectionId,
      reason,
    }: {
      inspectionId: string;
      reason?: string;
    }) => {
      const response = await apiClient.post<QualityInspection>(
        `/quality-inspections/${inspectionId}/reject`,
        {
          rejectionReason: reason,
          correctiveAction: '',
        },
      );
      return response;
    },
    onSuccess: (updatedInspection) => {
      toast.success('Quality inspection declined');
      patchInspectionInLists(queryClient, updatedInspection);
      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.dashboard(updatedInspection.project_id),
      });
    },
    onError: () => {
      toast.error('Failed to decline quality inspection');
    },
  });
}

export function useResetInspectionStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (inspectionId: string) => {
      const response = await apiClient.post<QualityInspection>(
        `/quality-inspections/${inspectionId}/reset`,
        {},
      );
      return response;
    },
    onSuccess: (updatedInspection) => {
      toast.success('Inspection status reset to completed');
      patchInspectionInLists(queryClient, updatedInspection);
      queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.dashboard(updatedInspection.project_id),
      });
    },
    onError: () => {
      toast.error('Failed to reset inspection status');
    },
  });
}

export function useDeleteQualityInspection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (inspectionId: string) => {
      const response = await apiClient.delete(`/quality-inspections/${inspectionId}`);
      return response;
    },
    onSuccess: (_, inspectionId) => {
      toast.success('Quality inspection deleted successfully');

      queryClient.invalidateQueries({
        queryKey: ['quality-inspections'],
      });

      queryClient.invalidateQueries({
        queryKey: ['quality-dashboard'],
      });

      queryClient.removeQueries({
        queryKey: ['quality-inspection', inspectionId],
      });
    },
    onError: (_error) => {
      toast.error('Failed to delete quality inspection');
    },
  });
}

export function useDetailedInspectionReport(inspectionId: string) {
  return useQuery({
    queryKey: ['detailed-inspection-report', inspectionId],
    queryFn: () =>
      apiClient.get<DetailedInspectionReport>(
        `/quality-inspections/${inspectionId}/detailed-report`,
        { silent: true },
      ),
    enabled: !!inspectionId,
    staleTime: 1000 * 60 * 2,
    retry: false,
    throwOnError: false,
  });
}
