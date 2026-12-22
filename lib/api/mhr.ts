import type { CostRegion, MachineRegionRate } from '@/lib/mhr/hr-rates-display';
import type { MachineRateBasis } from '@/lib/mhr/rate-basis';

import { apiClient } from './client';

export type MHRCalculationResult = {
  workingHoursPerYear: number;
  availableHoursPerYear: number;
  effectiveHoursPerYear: number;
  depreciationPerHour: number;
  interestPerHour: number;
  insurancePerHour: number;
  rentPerHour: number;
  maintenancePerHour: number;
  electricityPerHour: number;
  costOfOwnershipPerHour: number;
  totalFixedCostPerHour: number;
  totalVariableCostPerHour: number;
  totalOperatingCostPerHour: number;
  adminOverheadPerHour: number;
  profitMarginPerHour: number;
  totalMachineHourRate: number;
  depreciationPerAnnum: number;
  interestPerAnnum: number;
  insurancePerAnnum: number;
  rentPerAnnum: number;
  maintenancePerAnnum: number;
  electricityPerAnnum: number;
  totalFixedCostPerAnnum: number;
  totalVariableCostPerAnnum: number;
  totalAnnualCost: number;
  accessoriesCost: number;
  installationCost: number;
  totalCapitalInvestment: number;
};

export type MHRRecord = {
  id: string;
  userId: string;
  location: string;
  commodityCode: string;
  machineDescription?: string;
  manufacturer?: string;
  model?: string;
  machineName: string;
  specification?: string;
  shiftsPerDay: number;
  hoursPerShift: number;
  workingDaysPerYear: number;
  plannedMaintenanceHoursPerYear: number;
  capacityUtilizationRate: number;
  landedMachineCost: number;
  accessoriesCostPercentage: number;
  installationCostPercentage: number;
  paybackPeriodYears: number;
  interestRatePercentage: number;
  insuranceRatePercentage: number;
  machineFootprintSqm: number;
  rentPerSqmPerMonth: number;
  maintenanceCostPercentage: number;
  powerKwhPerHour: number;
  electricityCostPerKwh: number;
  adminOverheadPercentage: number;
  profitMarginPercentage: number;
  isManualEntry: boolean;
  manualMHRValue?: number;
  processGroup?: string;
  processRoute?: string;
  operation?: string;
  processCategory?: string;
  machineClass?: string;
  automationLevel?: string;
  operators?: number;
  wageGrade?: string;
  machinePriceUsd?: number;
  manufacturerCountry?: string;
  setupTimeHr?: number;
  lhrInrPerHr?: number;
  usdLaborRatePerHr?: number;
  usdLhrBase?: number;
  usdLhrBurden?: number;
  usdLhrTotal?: number;
  currency?: string;
  currencySymbol?: string;
  mhrUsdPerHour?: number;
  fullyBurdenedLocalPerHr?: number;
  fullyBurdenedUsdPerHr?: number;
  lhrUsdEffective?: number;
  specs?: Record<string, any>;
  directOverheadRate?: number;
  indirectOverheadRate?: number;
  directOverheadSource?: string;
  indirectOverheadSource?: string;
  laborRateSource?: string;
  economicsVersion?: number;
  benchmarkDirectOverheadRateUsdHr?: number;
  benchmarkIndirectOverheadRateUsdHr?: number;
  benchmarkLaborRateUsdHr?: number;
  benchmarkSourceKey?: string;
  calculatedMhrUsdHr?: number;
  legacyImportedMhrUsdHr?: number;
  mhrSource?: string;
  maxTonnage?: number;
  powerKw?: number;
  maxXMm?: number;
  maxYMm?: number;
  maxZMm?: number;
  maxDiameterMm?: number;
  maxLengthMm?: number;
  maxThicknessMm?: number;
  maxWorkpieceWeightKg?: number;
  maxThicknessMsMm?: number;
  maxThicknessSsMm?: number;
  maxThicknessAlMm?: number;
  maxThicknessCuMm?: number;
  cuttableMaterials?: string[];
  tieBarXMm?: number;
  tieBarYMm?: number;
  shotCapacityGrams?: number;
  minMoldHeightMm?: number;
  maxMoldHeightMm?: number;
  pressCycleTimeS?: number;
  capabilityVersion?: number;
  capabilitySource?: string;
  laborTimeStandard?: number;
  avgUtilization?: number;
  goodPartYield?: number;
  machineLengthMm?: number;
  machineWidthMm?: number;
  machineLifeYr?: number;
  machinePowerKw?: number;
  machineUptimePct?: number;
  annualMaintenanceFactorPct?: number;
  footprintAllowanceFactor?: number;
  installationFactorPct?: number;
  calculations: MHRCalculationResult;
  createdAt: string;
  updatedAt: string;
};

export function resolveMhrUsdRate(r: MHRRecord): number {
  return r.mhrUsdPerHour ?? r.calculations?.totalMachineHourRate ?? r.manualMHRValue ?? 0;
}

export type MachineListRow = MHRPickerRow | MHRRecord;

export function machineListRateUsd(r: MachineListRow): number {
  return 'calculations' in r ? resolveMhrUsdRate(r) : r.mhrUsdPerHour;
}

export type CreateMHRData = {
  location: string;
  commodityCode: string;
  machineDescription?: string;
  manufacturer?: string;
  model?: string;
  machineName: string;
  specification?: string;
  shiftsPerDay: number;
  hoursPerShift: number;
  workingDaysPerYear: number;
  plannedMaintenanceHoursPerYear: number;
  capacityUtilizationRate: number;
  landedMachineCost: number;
  accessoriesCostPercentage: number;
  installationCostPercentage: number;
  paybackPeriodYears: number;
  interestRatePercentage: number;
  insuranceRatePercentage: number;
  machineFootprintSqm: number;
  rentPerSqmPerMonth: number;
  maintenanceCostPercentage: number;
  powerKwhPerHour: number;
  electricityCostPerKwh: number;
  adminOverheadPercentage: number;
  profitMarginPercentage: number;
  isManualEntry?: boolean;
  manualMHRValue?: number;
  processGroup?: string;
  processRoute?: string;
  operation?: string;
  machineClass?: string;
  automationLevel?: string;
  wageGrade?: string;
  operators?: number;
  machinePriceUsd?: number;
  manufacturerCountry?: string;
  setupTimeHr?: number;
  lhrInrPerHr?: number;
  usdLaborRatePerHr?: number;
  usdLhrBase?: number;
  usdLhrBurden?: number;
  usdLhrTotal?: number;
  directOverheadRate?: number;
  indirectOverheadRate?: number;
  specs?: Record<string, any>;
  maxXMm?: number;
  maxYMm?: number;
  maxZMm?: number;
  maxDiameterMm?: number;
  maxLengthMm?: number;
  maxTonnage?: number;
  maxThicknessMm?: number;
  maxWorkpieceWeightKg?: number;
  powerKw?: number;
  maxThicknessMsMm?: number;
  maxThicknessSsMm?: number;
  maxThicknessAlMm?: number;
  maxThicknessCuMm?: number;
  cuttableMaterials?: string[];
};

export type UpdateMHRData = Partial<CreateMHRData>;

export type MHRQuery = {
  search?: string;
  location?: string;
  currency?: string;
  commodityCode?: string;
  processGroup?: string;
  machineClass?: string;
  page?: number;
  limit?: number;
};

export interface MHRPickerRow {
  id: string;
  machineName: string;
  location: string;
  machineClass?: string;
  benchmarkSourceKey?: string;
  processGroup?: string;
  commodityCode: string | null;
  mhrUsdPerHour: number;
}

export type MHRListResponse = {
  records: MHRRecord[];
  total: number;
  page: number;
  limit: number;
};

export type MHRReferenceDetail = {
  found: boolean;
  sourceKey: string | null;
  raw: Record<string, any> | null;
};

export type MHRBenchmarkEntry = {
  id: string;
  machineName: string;
  processGroup: string;
  machineClass?: string;
  location: string;
  machineRef?: string;
  isBenchmark: true;
  calculations: { totalMachineHourRate: number };
};

export const mhrApi = {
  getPickerRows: async (location?: string): Promise<MHRPickerRow[]> =>
    apiClient.get<MHRPickerRow[]>('/machine-rates/picker', {
      retry: false,
      ...(location ? { params: { location } } : {}),
    }),

  getAll: async (query?: MHRQuery): Promise<MHRListResponse | null> => {
    const params = new URLSearchParams();
    if (query?.search) params.append('search', query.search);
    if (query?.location) params.append('location', query.location);
    if (query?.currency) params.append('currency', query.currency);
    if (query?.commodityCode) params.append('commodityCode', query.commodityCode);
    if (query?.processGroup) params.append('processGroup', query.processGroup);
    if (query?.machineClass) params.append('machineClass', query.machineClass);
    if (query?.page) params.append('page', query.page.toString());
    if (query?.limit) params.append('limit', query.limit.toString());

    const queryString = params.toString();
    return apiClient.get<MHRListResponse>(
      `/machine-rates${queryString ? `?${queryString}` : ''}`,
      {
        silent: true,
        retry: false,
      },
    );
  },

  getCategories: async (processGroup?: string): Promise<string[]> => {
    return (
      (await apiClient.get<string[]>('/machine-rates/categories', {
        silent: true,
        retry: false,
        ...(processGroup ? { params: { processGroup } } : {}),
      })) ?? []
    );
  },

  getCategoriesWithClass: async (
    processGroup?: string,
  ): Promise<Array<{ category: string; machineClass: string | null }>> => {
    return (
      (await apiClient.get<Array<{ category: string; machineClass: string | null }>>(
        '/machine-rates/categories-with-class',
        {
          silent: true,
          retry: false,
          ...(processGroup ? { params: { processGroup } } : {}),
        },
      )) ?? []
    );
  },

  getProcessGroups: async (): Promise<string[]> => {
    return (
      (await apiClient.get<string[]>('/machine-rates/process-groups', {
        silent: true,
        retry: false,
      })) ?? []
    );
  },

  getLocations: async (): Promise<string[]> => {
    return (
      (await apiClient.get<string[]>('/machine-rates/locations', {
        silent: true,
        retry: false,
      })) ?? []
    );
  },

  getRegions: async (location: string): Promise<CostRegion[]> => {
    const regions: CostRegion[] | null = await apiClient.get<CostRegion[]>(
      `/machine-rates/regions?location=${encodeURIComponent(location)}`,
      { silent: true, retry: false },
    );
    return regions ?? [];
  },

  getRateBasis: (id: string, region?: string | null): Promise<MachineRateBasis> =>
    apiClient.get<MachineRateBasis>(
      `/machine-rates/${id}/rate-basis${region ? `?region=${encodeURIComponent(region)}` : ''}`,
    ),

  getRegionRates: async (
    location: string,
    region: string,
  ): Promise<MachineRegionRate[]> => {
    const rates: MachineRegionRate[] | null = await apiClient.get<MachineRegionRate[]>(
      `/machine-rates/region-rates?location=${encodeURIComponent(location)}&region=${encodeURIComponent(region)}`,
      { silent: true, retry: false },
    );
    return rates ?? [];
  },

  getManufacturerCountries: async (): Promise<string[]> => {
    return (
      (await apiClient.get<string[]>('/machine-rates/manufacturer-countries', {
        silent: true,
        retry: false,
      })) ?? []
    );
  },

  getWageGrades: async (): Promise<string[]> => {
    return (
      (await apiClient.get<string[]>('/machine-rates/wage-grades', {
        silent: true,
        retry: false,
      })) ?? []
    );
  },

  getById: async (id: string): Promise<MHRRecord> => {
    return apiClient.get<MHRRecord>(`/machine-rates/${id}`);
  },

  getReferenceDetail: async (id: string): Promise<MHRReferenceDetail> => {
    return (
      (await apiClient.get<MHRReferenceDetail>(`/machine-rates/${id}/reference-detail`, {
        silent: true,
        retry: false,
      })) ?? { found: false, sourceKey: null, raw: null }
    );
  },

  create: async (data: CreateMHRData): Promise<MHRRecord> => {
    return apiClient.post<MHRRecord>('/machine-rates', data);
  },

  update: async (id: string, data: UpdateMHRData): Promise<MHRRecord> => {
    return apiClient.put<MHRRecord>(`/machine-rates/${id}`, data);
  },

  delete: async (id: string): Promise<void> => {
    return apiClient.delete(`/machine-rates/${id}`);
  },

  deleteAll: async (): Promise<{ deleted: number }> => {
    return (
      apiClient.delete<{ deleted: number }>('/machine-rates?confirm=delete-all') ?? {
        deleted: 0,
      }
    );
  },

  getBenchmarkRates: async (
    location?: string,
    processGroup?: string,
    machineClass?: string,
  ): Promise<MHRBenchmarkEntry[]> => {
    const params = new URLSearchParams();
    if (location) params.append('location', location);
    if (machineClass) params.append('machineClass', machineClass);
    else if (processGroup) params.append('processGroup', processGroup);
    const qs = params.toString();
    return (
      (await apiClient.get<MHRBenchmarkEntry[]>(
        `/machine-rates/benchmark${qs ? `?${qs}` : ''}`,
        { silent: true, retry: false },
      )) ?? []
    );
  },

  importFromExcel: async (
    file: File,
  ): Promise<{ imported: number; skipped: number; errors: string[] }> => {
    const formData = new FormData();
    formData.append('file', file);
    return (
      (await apiClient.uploadFiles<{
        imported: number;
        skipped: number;
        errors: string[];
      }>('/machine-rates/imports', formData)) ?? { imported: 0, skipped: 0, errors: [] }
    );
  },
};
