import {
  useQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { apiClient } from '../client';
import { useAuthEnabledWith } from './useAuthEnabled';
import { toast } from 'sonner';
import type { FeatureGraph, OccurrenceScore } from '@/lib/types/manufacturing';
import type { SourceRef } from '@/lib/calculators/input-source';

export type { OccurrenceScore };

export interface BOMItem {
  id: string;
  bomId: string;
  name: string;
  partNumber?: string;
  description?: string;
  itemType: 'assembly' | 'sub_assembly' | 'child_part' | 'specification';
  quantity: number;
  annualVolume: number | null;
  unit?: string;
  material?: string;
  materialGrade?: string;
  bomLevel?: string;
  materialId?: string;
  makeBuy?: 'make' | 'buy';
  unitCost?: number;
  computedCost?: number;
  computedCostCurrency?: string;
  parentItemId?: string;
  sortOrder: number;
  file3dPath?: string;
  file2dPath?: string;
  fileDxfPath?: string;
  fileBoardPath?: string;
  fileStepPath?: string;
  instancePlacements?: number[][];
  createdAt: string;
  updatedAt: string;
  weight?: number;
  unitWeight?: number;
  maxLength?: number;
  length?: number;
  maxWidth?: number;
  width?: number;
  maxHeight?: number;
  height?: number;
  surfaceArea?: number;
  toleranceGrade?: string;
  surfaceFinish?: string;
  heatTreatment?: string;
  hardness?: string;
  leadTime?: string;
  revision?: string;
  qualityStandard?: string;
  inspectionLevel?: string;
  volume?: number;
  thumbnailUrl?: string;
  partName?: string;
  featureGraph?: FeatureGraph;
  familyClassification?: string;
  familyConfidence?: number;
  // costing calculation; absent/cleared falls through to the real CAD value.
  scenarioOverrides?: Record<string, unknown>;
  resolvedCostingInputs?: ResolvedCostingInputs;
  sheetThicknessMm?: number;
  cutLengthMm?: number;
  bendCount?: number;
  holeCount?: number;
  pierceCount?: number;
  flatPatternAreaMm2?: number;
  materialSource?: string;
  materialConfidence?: number;
  surfaceFinishRa?: number;
  surfaceFinishConfidence?: number;
  coating?: string;
  coatingConfidence?: number;
  complexity?: string;
  tightestToleranceMm?: number;
  toleranceConfidence?: number;
  drawingIntelligence?: import('@/lib/api/vave').DrawingAnalysisResult;
  validationConfig?: {
    solverType: 'fea_plastic_elastic' | 'fea_elastic_only' | 'geometric_unfolding';
    surfaceForFlattening: 'mid_surface' | 'larger_area' | 'smaller_area';
    fillHolesInBlanks: boolean;
  } | null;
}

export interface MaterialDensityResult {
  densityGCm3: number | null;
  materialName: string | null;
  materialGrade: string | null;
}

export function useMaterialDensity(grade: string | null | undefined) {
  return useQuery({
    queryKey: ['material-density', grade ?? null],
    queryFn: () =>
      apiClient.get<MaterialDensityResult>(
        `/bom-items/material-density?grade=${encodeURIComponent(grade as string)}`,
      ),
    enabled: useAuthEnabledWith(!!grade?.trim()),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
}

export interface CreateBOMItemDto {
  bomId: string;
  name: string;
  partNumber: string;
  description?: string | undefined;
  itemType: 'assembly' | 'sub_assembly' | 'child_part' | 'specification';
  quantity: number;
  annualVolume?: number | undefined;
  unit?: string | undefined;
  material?: string | undefined;
  materialGrade?: string | undefined;
  makeBuy?: 'make' | 'buy' | undefined;
  unitCost?: number | undefined;
  parentItemId?: string | undefined;
  sortOrder?: number | undefined;
  weight?: number | undefined;
  maxLength?: number | undefined;
  maxWidth?: number | undefined;
  maxHeight?: number | undefined;
  surfaceArea?: number | undefined;
  volume?: number | undefined;
}

export interface UpdateBOMItemDto {
  name?: string | undefined;
  partNumber?: string | undefined;
  description?: string | undefined;
  itemType?: 'assembly' | 'sub_assembly' | 'child_part' | 'specification' | undefined;
  quantity?: number | undefined;
  annualVolume?: number | undefined;
  unit?: string | undefined;
  material?: string | undefined;
  materialGrade?: string | undefined;
  materialSource?: string | undefined;
  bomLevel?: string | undefined;
  makeBuy?: 'make' | 'buy' | undefined;
  unitCost?: number | undefined;
  parentItemId?: string | undefined;
  sortOrder?: number | undefined;
  weight?: number | undefined;
  maxLength?: number | undefined;
  maxWidth?: number | undefined;
  maxHeight?: number | undefined;
  surfaceArea?: number | undefined;
  volume?: number | undefined;
  validationConfig?: {
    solverType: 'fea_plastic_elastic' | 'fea_elastic_only' | 'geometric_unfolding';
    surfaceForFlattening: 'mid_surface' | 'larger_area' | 'smaller_area';
    fillHolesInBlanks: boolean;
  } | null;
}

const bomItemKeys = {
  all: ['bom-items'] as const,
  lists: () => [...bomItemKeys.all, 'list'] as const,
  list: (bomId?: string) => [...bomItemKeys.lists(), bomId] as const,
  details: () => [...bomItemKeys.all, 'detail'] as const,
  detail: (id: string) => [...bomItemKeys.details(), id] as const,
};

export const BOM_ITEMS_PAGE_MAX = 1000;

export function useBOMItems(bomId?: string) {
  return useQuery({
    queryKey: bomItemKeys.list(bomId),
    queryFn: async () => {
      if (!bomId) return { items: [] };
      return apiClient.get<{ items: BOMItem[] }>(
        `/bom-items?bomId=${encodeURIComponent(bomId)}&limit=${BOM_ITEMS_PAGE_MAX}`,
      );
    },
    enabled: useAuthEnabledWith(!!bomId),
    staleTime: 2 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });
}

export function useBOMItem(itemId?: string) {
  return useQuery({
    queryKey: bomItemKeys.detail(itemId!),
    queryFn: async () => {
      return apiClient.get<BOMItem>(`/bom-items/${itemId}`);
    },
    enabled: useAuthEnabledWith(!!itemId),
    staleTime: 1000 * 60 * 2,
  });
}

export function invalidateBOMItemUpdateQueries(
  queryClient: QueryClient,
  data: BOMItem,
): void {
  queryClient.setQueryData(bomItemKeys.detail(data.id), data);
  queryClient.invalidateQueries({ queryKey: bomItemKeys.list(data.bomId) });
  queryClient.invalidateQueries({ queryKey: bomItemKeys.detail(data.id) });
  queryClient.invalidateQueries({ queryKey: ['bom-items', data.id, 'cost-summary'] });
  queryClient.invalidateQueries({ queryKey: ['bom-items', data.id, 'route-comparison'] });
  queryClient.invalidateQueries({ queryKey: ['bom-items', data.id, 'dfm-scores'] });
  queryClient.invalidateQueries({ queryKey: ['bom-items', data.id, 'plastic-dfm'] });
  queryClient.invalidateQueries({ queryKey: ['bom-items', data.id, 'part-summary'] });
}

export function useUpdateBOMItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateBOMItemDto }) => {
      return apiClient.put<BOMItem>(`/bom-items/${id}`, data);
    },
    onSuccess: async (data) => {
      if (data) invalidateBOMItemUpdateQueries(queryClient, data);
    },
    onError: (error: any) => {
      const status = error?.status || error?.response?.status;
      if (status === 400) {
        toast.error('Please check that all BOM item information is valid.');
      } else if (status === 404) {
        toast.error('This BOM item no longer exists. It may have been deleted.');
      } else if (status === 409) {
        toast.error('Another user is editing this item. Please refresh and try again.');
      } else if (status === 403) {
        toast.error('You do not have permission to edit this BOM item.');
      } else if (status === 422) {
        toast.error('Please ensure quantity and volume are valid numbers.');
      } else {
        toast.error('Unable to update BOM item. Please try again or contact support.');
      }
    },
  });
}

export function usePatchScenarioOverrides() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => {
      return apiClient.patch<BOMItem>(`/bom-items/${id}/scenario-overrides`, patch);
    },
    onSuccess: (data) => {
      if (data) {
        queryClient.invalidateQueries({ queryKey: bomItemKeys.detail(data.id) });
        queryClient.invalidateQueries({
          queryKey: ['bom-items', data.id, 'cost-summary'],
        });
        queryClient.invalidateQueries({
          queryKey: ['bom-items', data.id, 'route-comparison'],
        });
      }
    },
    onError: () => {
      toast.error('Failed to save override. Please try again.');
    },
  });
}

export interface CatalogOperation {
  operations: string[];
  featureType: string;
  variant: string;
  diameterMm: number | null;
  count: number;
  featureIds: string[];
  status: 'resolved' | 'undecided' | 'infeasible';
  children: { operation: string; featureType: string; featureFaceIds?: number[][] }[];
  reason?: string;
  featureFaceIds?: number[][];
}

export interface CalculationTraceStep {
  fieldName: string;
  displayLabel: string;
  kind: 'input' | 'calculated';
  value: number | string | null;
  unit?: string | null;
  source?: string;
  formula?: string;
  stepType?: 'physics' | 'lookup';
  override?: { original: number | null; reason: string };
  evidence?: string;
  ref?: SourceRef;
  group?: string;
  groupField?: string;
  sumOf?: SummedOperation[];
  operation?: number;
  settable?: { calculator: string; field: string };
}

export interface SummedOperation {
  operation: number;
  name: string;
  seconds: number;
  count?: number;
  factor?: number;
}

export type LookupPolicyType = 'EXACT_MATCH' | 'INTERPOLATE' | 'RANGE' | 'FORMULA';

export interface LookupQueryParam {
  column: string;
  value: string | number;
  unit?: string;
}

export interface LookupTableRow {
  columns: Record<string, string | number>;
  matchedDimensions?: number;
  totalDimensions?: number;
}

export interface LookupResolution {
  table: string;
  policy: LookupPolicyType;
  queryParams: LookupQueryParam[];
  matchedRow: LookupTableRow | null;
  nearestRows: LookupTableRow[];
}

export interface ValidatedInput {
  fieldName: string;
  value: string | number;
  source: string;
}

export interface LookupGap {
  gapType: 'missing_lookup';
  process: string;
  machineClass: string;
  inputValidation: ValidatedInput[];
  lookupResolution: LookupResolution;
  requiredAction: string;
  suggestedSources?: string[];
  priority: 'low' | 'medium' | 'high';
}
export interface UnsupportedOperationGap {
  gapType: 'unsupported_operation';
  process: string;
  machineClass: string;
  reason: string;
  requiredCapability?: string;
  requiredAction?: string;
}
export type PhysicsGap = LookupGap | UnsupportedOperationGap;

export type ConfidenceLevel = 'verified' | 'derived' | 'unsupported';

export interface BlankSpecDto {
  form:
    | 'sheet'
    | 'round_bar'
    | 'hex_bar'
    | 'rectangular_bar'
    | 'square_bar'
    | 'plate'
    | 'round_tube'
    | 'billet'
    | 'extrusion'
    | 'casting'
    | 'granules'
    | 'forging';
  sizeLabel: string;
  forgedWeightKg?: number;
  grossWeightKg: number;
  netWeightKg: number;
  utilizationPct: number;
  wasteKg: number;
  wasteCost: number;
  nestingDimensionSource?:
    | 'cad_flat_pattern_bounding_rect'
    | 'drawing_flat_pattern_bounding_rect'
    | 'folded_3d_bounding_box';
  nestingDimensionConfidence?: 'verified' | 'fallback';
  sheetWidthMm?: number;
  sheetLengthMm?: number;
  sheetSource?: string;
  kerfMm?: number;
  kerfSource?: string;
  edgeMarginMm?: number;
  candidateSheets?: Array<{ widthMm: number; lengthMm: number; source: string }>;
  partsPerSheet?: number;
  sheetWeightKg?: number;
  sheetsRequired?: number;
  plannedParts?: number;
  excessPositions?: number;
  actualBatchGrossMaterialKg?: number;
  nestingMethod?: 'true_shape' | 'rectangle_grid_fallback';
  nestingFallbackReason?: string;
  calculatorId?: string;
  calculatorVersion?: number;
  calculationTrace?: CalculationTraceStep[];
  confidence?: ConfidenceLevel;
  stockFormOverrideNote?: string;
  stockVolumeMm3?: number;
  densityKgM3?: number;
}

export type CostingInputSource =
  'request' | 'scenario_override' | 'item_column' | 'derived' | 'default' | 'absent';

export interface ResolvedCostingInputs {
  batchSize: number;
  location: string | null;
  annualVolume: number | null;
  productionLifeYears: number;
  derivedBatchSize: number | null;
  provenance: {
    batchSize: CostingInputSource;
    location: CostingInputSource;
    annualVolume: CostingInputSource;
    productionLifeYears: CostingInputSource;
  };
}

export async function createBOMItem(dto: CreateBOMItemDto): Promise<BOMItem> {
  const data = await apiClient.post<BOMItem>('/bom-items', dto);
  if (!data) throw new Error('Failed to create BOM item');
  return data;
}

export async function updateBOMItem(id: string, dto: UpdateBOMItemDto): Promise<BOMItem> {
  const data = await apiClient.put<BOMItem>(`/bom-items/${id}`, dto);
  if (!data) throw new Error('Failed to update BOM item');
  return data;
}

export async function deleteBOMItem(id: string): Promise<void> {
  await apiClient.delete(`/bom-items/${id}`);
}

export async function updateBOMItemsSortOrder(
  items: Array<{ id: string; sortOrder: number }>,
): Promise<void> {
  await apiClient.patch('/bom-items/reorder', { items });
}
