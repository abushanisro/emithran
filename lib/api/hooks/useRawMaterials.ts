import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import { apiClient } from '../client';
import { toast } from 'sonner';

import type { Currency, Country, MaterialShape } from '@/lib/constants/materials';

export interface RawMaterial {
  id: string;
  materialGroup: string;
  materialClass?: string | null;
  material: string;
  materialGrade?: string;
  description?: string;
  stockFormsPriced?: number;
  materialType?: string;
  materialDescription?: string;
  densityKgM3?: number;
  cost?: number;
  unitCost?: number;
  currency?: Currency;
  userId: string;
  createdAt: Date;
  updatedAt: Date;

  costFrance?: number;
  costGermany?: number;
  costWEurope?: number;
  costUsa?: number;
  costIndia?: number;
  costIndiaKind?:
    | 'market_benchmark'
    | 'estimated_regional'
    | 'supplier_quote'
    | 'customer_approved'
    | null;
  costIndiaConfidence?: 'listed' | 'derived' | 'estimate' | null;
  costIndiaAsOf?: string | null;
  costIndiaSource?: string | null;
  costIndiaStaleSince?: string | null;
  costEEurope?: number;
  costChina?: number;
  costMexico?: number;

  density?: number;
  ultimate_tensile_strength?: number;
  ultimateTensileStrength?: number;
  yield_tensile_strength?: number;
  yieldTensileStrength?: number;
  shearing_strength?: number;
  shearingStrength?: number;
  astm_standard?: string;
  astmStandard?: string;
  din_standard?: string;
  dinStandard?: string;
  en_standard?: string;
  enStandard?: string;
  jis_standard?: string;
  jisStandard?: string;
  matchTier?: string;
  matchReason?: string;
  matchIsBest?: boolean;
  shape?: MaterialShape;
  stockForm?: string;
  matlState?: string;
  country?: Country;
  hardness?: number;
  hardnessSystem?: string;
  cutCode?: number;
  elasticModulusGpa?: number;
  poissonRatio?: number;
  elongationPct?: number;
  electricalConductivityIacsPct?: number;
  thermalConductivityWMk?: number;
  strengthCoeffKMpa?: number;
  strainHardeningExponentN?: number;
  lankfordCoefficientR?: number;
  millingSpeedMMin?: number;
  scrapFactor?: number;

  regrinding?: string;
  regrindingPercentage?: number;
  clampingPressureMpa?: number;
  ejectDeflectionTempC?: number;
  meltingTempC?: number;
  moldTempC?: number;
  specificHeatMelt?: number;
  thermalConductivityMelt?: number;
}

export interface RawMaterialListResponse {
  items: RawMaterial[];
  total: number;
  processMaterialGroups?: string[];
}

export interface QueryRawMaterialsParams {
  search?: string;
  materialGroup?: string;
  materialClass?: string;
  processGroup?: string;
  material?: string;
  stockLocation?: 'USA' | 'India';
  country?: Country;
  currency?: Currency;
  shape?: MaterialShape;
  minCost?: number;
  maxCost?: number;
  minDensity?: number;
  maxDensity?: number;
  minMeltingTemp?: number;
  maxMeltingTemp?: number;
  year?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface CreateRawMaterialData {
  materialGroup: string;
  material: string;
  materialType?: string;
  materialDescription?: string;
  regrinding?: string;
  regrindingPercentage?: number;
  clampingPressureMpa?: number;
  ejectDeflectionTempC?: number;
  meltingTempC?: number;
  moldTempC?: number;
  densityKgM3?: number;
  specificHeatMelt?: number;
  thermalConductivityMelt?: number;
  year?: number;
  unitCost?: number;
  currency?: Currency;
  country?: Country;
  shape?: MaterialShape;
  density?: number;
  ultimate_tensile_strength?: number;
  yield_tensile_strength?: number;
  shearing_strength?: number;
  astm_standard?: string;
  din_standard?: string;
  en_standard?: string;
  jis_standard?: string;
  strengthCoeffKMpa?: number;
  strainHardeningExponentN?: number;
  lankfordCoefficientR?: number;
  millingSpeedMMin?: number;
  scrapFactor?: number;
}

export interface StatedMaterialMatch {
  found: 'in_process' | 'elsewhere' | 'nowhere';
  material: string | null;
  reason: string;
  options: { material: string; why: string }[];
}

export async function statedMaterialMatch(
  stated: string,
  processGroup: string,
): Promise<StatedMaterialMatch> {
  const got = await apiClient.get<{
    found: StatedMaterialMatch['found'];
    reason: string;
    material: { material: string } | null;
    options: { material: { material: string }; why: string }[];
  }>('/raw-materials/stated-match', { params: { stated, processGroup } });
  return {
    found: got.found,
    reason: got.reason,
    material: got.material?.material ?? null,
    options: got.options.map((o) => ({ material: o.material.material, why: o.why })),
  };
}

export function rawMaterialsListQuery(params?: QueryRawMaterialsParams) {
  return {
    queryKey: ['raw-materials', 'list', params],
    queryFn: async () => {
      const response = await apiClient.get<RawMaterialListResponse>('/raw-materials', {
        ...(params !== undefined ? { params } : {}),
      });
      return response;
    },
    staleTime: 1000 * 60 * 5,
  };
}

export function useRawMaterials(
  params?: QueryRawMaterialsParams,
  options?: { enabled?: boolean; keepPrevious?: boolean },
) {
  return useQuery({
    ...rawMaterialsListQuery(params),
    enabled: options?.enabled ?? true,
    ...(options?.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

export interface MaterialAlias {
  aliasNormalized: string;
  rawMaterialId: string;
}

export function useMaterialAliases() {
  return useQuery({
    queryKey: ['raw-materials', 'aliases'],
    queryFn: async () => {
      const response = await apiClient.get<MaterialAlias[]>('/raw-materials/aliases');
      return response ?? [];
    },
    staleTime: 1000 * 60 * 30,
  });
}

export interface MaterialStockPrice {
  referenceMaterial: string;
  rawMaterialName: string | null;
  stockForm: string;
  location: string;
  pricePerKg: number;
  currencyCode: string;
  source: string;
}

export function useMaterialStockPrices() {
  return useQuery({
    queryKey: ['raw-materials', 'stock-prices'],
    queryFn: async () =>
      (await apiClient.get<MaterialStockPrice[]>('/raw-materials/stock-prices')) ?? [],
    staleTime: 1000 * 60 * 30,
  });
}

export function useMaterialClasses(names: readonly string[]) {
  const unique = [...new Set(names.filter(Boolean))].sort();
  return useQuery({
    queryKey: ['raw-materials', 'classes', unique],
    queryFn: () =>
      apiClient.post<Record<string, string | null>>('/raw-materials/classes', {
        names: unique,
      }),
    enabled: unique.length > 0,
    staleTime: 1000 * 60 * 5,
  });
}

export function useRawMaterialFilterOptions() {
  return useQuery({
    queryKey: ['raw-materials', 'filter-options'],
    queryFn: async () => {
      const response = await apiClient.get<{
        materialGroups: string[];
        materialClasses: string[];
        materialTypes: string[];
        countries: Country[];
        currencies: Currency[];
        shapes: MaterialShape[];
        years: number[];
        costRange: { min: number; max: number };
        densityRange: { min: number; max: number };
        temperatureRange: { min: number; max: number };
      }>('/raw-materials/filter-options');

      return response;
    },
    staleTime: 1000 * 60 * 30,
  });
}

export function useCreateRawMaterial() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: CreateRawMaterialData) => {
      const response = await apiClient.post<RawMaterial>('/raw-materials', data);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['raw-materials'] });
      toast.success('Raw material created successfully');
    },
    onError: (error: any) => {
      toast.error(error?.message || 'Failed to create raw material');
    },
  });
}

export function useDeleteRawMaterial() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/raw-materials/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['raw-materials'] });
      toast.success('Raw material deleted successfully');
    },
    onError: (error: any) => {
      toast.error(error?.message || 'Failed to delete raw material');
    },
  });
}

export function useDeleteAllRawMaterials() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const response = await apiClient.delete<{ message: string; deleted: number }>(
        '/raw-materials?confirm=delete-all',
      );

      if (!response) {
        throw new Error('Failed to delete all materials');
      }

      return response;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['raw-materials'] });
      toast.success(`Successfully deleted ${data.deleted} materials`);
    },
    onError: (error: any) => {
      toast.error(error?.message || 'Failed to delete all materials');
    },
  });
}

export function useUploadRawMaterialsExcel() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);

      if (process.env.NODE_ENV === 'development') {
      }

      const response = await apiClient.uploadFiles<{
        message: string;
        created: number;
        failed: number;
        errors?: any[];
        dataWarnings?: string[];
      }>('/raw-materials/imports', formData, {
        timeout: 300000,
      });

      if (process.env.NODE_ENV === 'development') {
      }
      return response;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['raw-materials'] });

      if (
        process.env.NODE_ENV === 'development' &&
        data.errors &&
        data.errors.length > 0
      ) {
        console.group('Excel Upload Errors');
        console.table(data.errors.slice(0, 10));

        if (data.errors[0]) {
          if (data.errors[0].columns) {
          }

          if (data.errors[0].message) {
          }
        }

        console.groupEnd();
      }

      if (data.failed > 0) {
        const errorMsg = data.errors?.[0]?.message || 'Unknown error';
        toast.error(
          `Upload completed: ${data.created} created, ${data.failed} failed.\n${errorMsg}\nCheck browser console (F12) for full details.`,
          { duration: 10000 },
        );
      } else if (data.dataWarnings && data.dataWarnings.length > 0) {
        toast.warning(
          `Imported ${data.created} materials. ${data.dataWarnings.length} rows have missing density or cost — check your Excel source.\nFirst: ${data.dataWarnings[0]}`,
          { duration: 12000 },
        );
      } else {
        toast.success(`Successfully imported ${data.created} materials`);
      }
    },
    onError: (error: any) => {
      toast.error(error?.message || 'Failed to upload Excel file');
    },
  });
}

export interface RawMaterialProperty {
  propertyKey: string;
  valueNum: number | null;
  valueText: string | null;
  unit: string | null;
  sourceVersion: string;
}

export function useRawMaterialProperties(materialId: string | null) {
  return useQuery({
    queryKey: ['raw-materials', 'properties', materialId],
    queryFn: () =>
      apiClient.get<RawMaterialProperty[]>(`/raw-materials/${materialId}/properties`),
    enabled: !!materialId,
    staleTime: 1000 * 60 * 10,
  });
}

export interface MaterialStockPriceRow {
  stockForm: string;
  location: string;
  pricePerKg: number;
  currencyCode: string;
  source: string;
  priceAsOf?: string | null;
  staleSince?: string | null;
}

export function useStockForms() {
  return useQuery({
    queryKey: ['raw-materials', 'stock-forms'],
    queryFn: () => apiClient.get<{ forms: string[] }>('/raw-materials/stock-forms'),
    staleTime: 1000 * 60 * 60,
  });
}

export function useRawMaterialStockPrices(materialId: string | null) {
  return useQuery({
    queryKey: ['raw-materials', 'stock-prices', materialId],
    queryFn: () =>
      apiClient.get<MaterialStockPriceRow[]>(`/raw-materials/${materialId}/stock-prices`),
    enabled: !!materialId,
  });
}

export interface RawMaterialEditorData {
  material: RawMaterial;
  properties: RawMaterialProperty[];
  stockPrices: MaterialStockPriceRow[];
  stockForms: string[];
}

export interface RawMaterialEditorSave {
  core: {
    materialGroup: string;
    material: string;
    grade: string | null;
    materialType: string | null;
    materialDescription: string | null;
    costUsa: number | null;
  };
  properties: Array<{
    propertyKey: string;
    valueNum?: number | null;
    valueText?: string | null;
  }>;
  stockPrices: Array<{ stockForm: string; location: string; pricePerKg: number }>;
}

export function useRawMaterialEditor(materialId: string | null) {
  return useQuery({
    queryKey: ['raw-materials', 'editor', materialId],
    queryFn: () =>
      apiClient.get<RawMaterialEditorData>(`/raw-materials/${materialId}/editor`),
    enabled: !!materialId,
  });
}

export function useSaveRawMaterialEditor(materialId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: RawMaterialEditorSave) =>
      apiClient.put<RawMaterialEditorData>(
        `/raw-materials/${materialId}/editor`,
        payload,
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(['raw-materials', 'editor', materialId], saved);
      queryClient.invalidateQueries({ queryKey: ['raw-materials'] });
    },
  });
}
