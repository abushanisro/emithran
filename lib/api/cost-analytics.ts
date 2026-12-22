import { apiClient } from '@/lib/api/client';

export type CostElement =
  'rawMaterial' | 'process' | 'tooling' | 'packagingLogistics' | 'procuredParts';

export type CostDriver =
  | 'machineTime'
  | 'labourTime'
  | 'setup'
  | 'processScrap'
  | 'processOther'
  | 'materialInPart'
  | 'materialRemoved'
  | 'materialScrap'
  | 'materialOverhead'
  | 'materialOther'
  | 'tooling'
  | 'packagingLogistics'
  | 'procuredParts';

export interface PartCostRow {
  id: string;
  name: string;
  partNumber: string | null;
  bomId: string;
  bomName: string;
  projectId: string | null;
  unitCost: number;
  elements: Record<CostElement, number>;
  annualVolume: number | null;
  annualSpend: number | null;
  weightKg: number | null;
  cycleTimeS: number;
  costedAt: string | null;
  askPrice: number | null;
  askEntered: number | null;
  askCurrency: string;
  gap: number | null;
  annualGap: number | null;
}

export interface GroupCost {
  name: string;
  parts: number;
  records: number;
  unitCost: number;
  annualSpend: number;
  annualHours: number;
}
export interface MaterialCost {
  name: string;
  parts: number;
  unitCost: number;
  annualSpend: number;
  grossKg: number;
  netKg: number;
}
export interface BomCost {
  id: string;
  name: string;
  projectId: string | null;
  projectName: string | null;
  parts: number;
  costed: number;
  unitCost: number;
  annualSpend: number;
  elements: Record<CostElement, number>;
  askAnnual: number;
  askShouldCostAnnual: number;
}

export interface CostAnalytics {
  currency: string;
  fxRates: Record<string, number>;
  coverage: {
    parts: number;
    costed: number;
    notCosted: number;
    unresolved: number;
    withAnnualVolume: number;
    withAskPrice: number;
    askPriceUnconverted: number;
  };
  totals: {
    unitCost: number;
    annualSpend: number;
    annualHours: number;
    grossKg: number;
    netKg: number;
    elements: Record<CostElement, { unitCost: number; annualSpend: number }>;
  };
  savings: {
    parts: number;
    askAnnual: number;
    shouldCostAnnual: number;
    opportunityAnnual: number;
    partsAboveShouldCost: number;
    partsBelowShouldCost: number;
    shortfallAnnual: number;
  };
  drivers: { key: CostDriver; unitCost: number; annualSpend: number }[];
  parts: PartCostRow[];
  partsOmitted: number;
  processGroups: GroupCost[];
  machines: GroupCost[];
  materials: MaterialCost[];
  boms: BomCost[];
}

export const costAnalyticsApi = {
  get: () => apiClient.get<CostAnalytics>('/cost-analytics'),
};
