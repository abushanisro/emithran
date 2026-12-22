import { spendingAi } from '@/lib/ai/usage-events';

import { apiClient } from './client';

export interface VaveProject {
  id: string;
  name: string;
  productFamily: string | null;
  description: string | null;
  status: 'phase1' | 'phase2' | 'phase3' | 'complete';
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
  bomCount?: number;
  ideaCount?: number;
  totalSavings?: number;
}

export interface VaveBomItem {
  id: string;
  projectId: string;
  partNumber: string;
  description: string | null;
  level: number;
  parentPn: string | null;
  quantity: number;
  unitCost: number;
  annualVolume: number;
  annualSpend: number;
  material: string | null;
  process: string | null;
  supplierName: string | null;
  drawingUrl: string | null;
  modelUrl: string | null;
  drawingAnalysis: DrawingAnalysisResult | null;
  createdAt: string;
}

export interface VaveIdea {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  framework: 'SCAMPER' | 'TRIZ' | 'FAST' | 'Manual';
  scamperType: string | null;
  affectedParts: string[];
  estSavingsUsd: number;
  estInvestmentUsd: number;
  feasibility: 'High' | 'Medium' | 'Low';
  complexity: 'L1' | 'L2' | 'L3';
  risk: 'High' | 'Medium' | 'Low';
  quadrant: 'QuickWin' | 'Strategic' | 'FillIn' | 'Avoid' | null;
  status: 'draft' | 'approved' | 'in-progress' | 'done';
  timeToImplementMonths: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface VaveShouldCost {
  id: string;
  projectId: string;
  partNumber: string;
  description: string | null;
  actualCost: number;
  shouldCost: number;
  delta: number;
  deltaPct: number | null;
  materialCost: number | null;
  processCost: number | null;
  overhead: number | null;
  margin: number | null;
  benchmarkSource: string | null;
  createdAt: string;
}

export interface DrawingThread {
  size: string;
  pitch: number;
  count: number;
  extractionConfidence?: number;
  extractionSource?: 'drawing_ai' | 'drawing_confirmed' | 'engineer_verified';
}

export interface DrawingGdtCallout {
  type: string;
  tolerance: number;
  datum: string;
  confidence?: number;
}

export interface ClearanceHole {
  diameterMm: number;
  count: number;
  tolerancePlus?: number;
  toleranceMinus?: number;
}

export interface DrawingAnalysisResult {
  material: string;
  material_confidence: number;
  process: string;
  dimensions_mm: { L: number; W: number; H: number };
  tightest_tolerance_mm: number;
  tolerance_confidence: number;
  surface_finish_ra: number;
  surface_finish_confidence: number;
  sheet_thickness_mm: number;
  sheet_thickness_confidence: number;
  bend_count: number;
  heat_treatment: string;
  coating: string;
  complexity: 'simple' | 'medium' | 'complex';
  threads: DrawingThread[];
  gdt_callouts: DrawingGdtCallout[];
  clearanceHoles: ClearanceHole[];
  general_tolerances: string;
  drawing_revision: string;
  drawing_notes: string;
  drawing_intelligence_confidence: number;
  analyzedAt?: string;
}

export interface CreateVaveProject {
  name: string;
  productFamily?: string;
  description?: string;
}

export interface UpdateVaveProject extends Partial<CreateVaveProject> {
  status?: 'phase1' | 'phase2' | 'phase3' | 'complete';
}

export interface CreateVaveBomItem {
  partNumber: string;
  description?: string;
  level?: number;
  parentPn?: string;
  quantity?: number;
  unitCost?: number;
  annualVolume?: number;
  material?: string;
  process?: string;
  supplierName?: string;
  drawingUrl?: string;
  modelUrl?: string;
  drawingAnalysis?: Record<string, any>;
}

export interface CreateVaveIdea {
  title: string;
  description?: string;
  framework?: 'SCAMPER' | 'TRIZ' | 'FAST' | 'Manual';
  scamperType?: string;
  affectedParts?: string[];
  estSavingsUsd?: number;
  estInvestmentUsd?: number;
  feasibility?: 'High' | 'Medium' | 'Low';
  complexity?: 'L1' | 'L2' | 'L3';
  risk?: 'High' | 'Medium' | 'Low';
  quadrant?: 'QuickWin' | 'Strategic' | 'FillIn' | 'Avoid';
  status?: 'draft' | 'approved' | 'in-progress' | 'done';
  timeToImplementMonths?: number;
}

export interface CreateVaveShouldCost {
  partNumber: string;
  description?: string;
  actualCost: number;
  shouldCost: number;
  deltaPct?: number;
  materialCost?: number;
  processCost?: number;
  overhead?: number;
  margin?: number;
  benchmarkSource?: string;
}

export interface ParetoItem {
  id: string;
  partNumber: string;
  description: string | null;
  annualSpend: number;
  cumulativePct: number;
  isTopTwenty: boolean;
}

export interface AffinityGroup {
  name: string;
  parts: string[];
  totalCost: number;
  description: string;
}

export interface QFDRelationship {
  need: string;
  function: string;
  weight: 'Strong' | 'Medium' | 'Weak' | 'None';
}

export interface QFDMatrix {
  customerNeeds: string[];
  functions: string[];
  relationships: QFDRelationship[];
}

export interface CostAnalysisResult {
  paretoItems: ParetoItem[];
  affinityGroups: AffinityGroup[];
  focusAreas: string[];
  qfdMatrix?: QFDMatrix;
}

export interface ShouldCostResult {
  shouldCost: number;
  materialCost: number | null;
  processCost: number | null;
  overhead: number | null;
  margin: number | null;
  delta: number;
  deltaPct: number | null;
  benchmarkSource: string;
}

const AI_REQUEST = { retry: false, timeout: 200_000 } as const;

export const vaveApi = {
  getProjects: () => apiClient.get<VaveProject[]>('/vave-projects'),

  getProject: (id: string) => apiClient.get<VaveProject>(`/vave-projects/${id}`),

  createProject: (data: CreateVaveProject) =>
    apiClient.post<VaveProject>('/vave-projects', data),

  updateProject: (id: string, data: UpdateVaveProject) =>
    apiClient.put<VaveProject>(`/vave-projects/${id}`, data),

  deleteProject: (id: string) => apiClient.delete(`/vave-projects/${id}`),

  getBomItems: (projectId: string) =>
    apiClient.get<VaveBomItem[]>(`/vave-projects/${projectId}/bom`),

  bulkImportBom: (projectId: string, items: CreateVaveBomItem[]) =>
    apiClient.post<VaveBomItem[]>(`/vave-projects/${projectId}/bom/batches`, { items }),

  deleteBomItem: (projectId: string, itemId: string) =>
    apiClient.delete(`/vave-projects/${projectId}/bom/${itemId}`),

  getIdeas: (projectId: string) =>
    apiClient.get<VaveIdea[]>(`/vave-projects/${projectId}/ideas`),

  bulkCreateIdeas: (projectId: string, ideas: CreateVaveIdea[]) =>
    apiClient.post<VaveIdea[]>(`/vave-projects/${projectId}/ideas/batches`, { ideas }),

  updateIdea: (projectId: string, ideaId: string, data: Partial<CreateVaveIdea>) =>
    apiClient.put<VaveIdea>(`/vave-projects/${projectId}/ideas/${ideaId}`, data),

  deleteIdea: (projectId: string, ideaId: string) =>
    apiClient.delete(`/vave-projects/${projectId}/ideas/${ideaId}`),

  getShouldCosts: (projectId: string) =>
    apiClient.get<VaveShouldCost[]>(`/vave-projects/${projectId}/should-costs`),

  upsertShouldCost: (projectId: string, data: CreateVaveShouldCost) =>
    apiClient.post<VaveShouldCost>(`/vave-projects/${projectId}/should-costs`, data),

  aiCostAnalysis: (projectId: string) =>
    spendingAi(
      apiClient.post<CostAnalysisResult>(
        `/vave-projects/${projectId}/ai/cost-analysis`,
        {},
        AI_REQUEST,
      ),
    ),

  aiIdeation: (projectId: string) =>
    spendingAi(
      apiClient.post<CreateVaveIdea[]>(
        `/vave-projects/${projectId}/ai/ideation`,
        {},
        AI_REQUEST,
      ),
    ),

  aiShouldCost: (projectId: string, itemId: string) =>
    spendingAi(
      apiClient.post<ShouldCostResult>(
        `/vave-projects/${projectId}/should-cost-estimates/${itemId}`,
        {},
        AI_REQUEST,
      ),
    ),

  aiBomAnalysis: <T>(bom: VaveBomAnalysisInput) =>
    spendingAi(apiClient.post<T>('/vave-bom-analyses', bom, AI_REQUEST)),
};

export interface VaveBomAnalysisInput {
  bomName?: string | null | undefined;
  totalParts?: number | null | undefined;
  totalCost?: number | null | undefined;
  totalWeight?: number | null | undefined;
  makeVsBuy?: { make?: number | null | undefined; buy?: number | null | undefined };
  items: Record<string, string | number | null | undefined>[];
}
