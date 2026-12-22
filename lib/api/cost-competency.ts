import { apiClient } from './client';

export interface CostCompetencyAnalysis {
  id: string;
  nominationEvaluationId: string;
  costComponent: string;
  baseValue?: number;
  basePaymentTerm?: string;
  unit?: string;
  isRanking: boolean;
  sortOrder: number;
  vendorValues: CostVendorValue[];
}

export interface CostVendorValue {
  id: string;
  vendorId: string;
  numericValue?: number;
  textValue?: string;
}

export async function getCostAnalysis(
  nominationId: string,
): Promise<CostCompetencyAnalysis[]> {
  const response = await apiClient.get(
    `/supplier-nominations/${nominationId}/cost-analysis`,
  );
  return Array.isArray(response) ? response : [];
}

export function transformCostAnalysisToComponentData(
  costAnalysis: CostCompetencyAnalysis[],
  vendors: Array<{ id: string; name: string }>,
) {
  return costAnalysis.map((analysis) => {
    const supplierValues: number[] = [];
    const paymentTerms: string[] = [];

    vendors.forEach((vendor) => {
      const vendorValue = analysis.vendorValues.find((vv) => vv.vendorId === vendor.id);

      if (analysis.costComponent === 'Payment Terms') {
        paymentTerms.push(vendorValue?.textValue || '');
      } else {
        supplierValues.push(vendorValue?.numericValue || 0);
      }
    });

    return {
      id: parseInt(analysis.id.slice(-3), 16) || analysis.sortOrder,
      costComponent: analysis.costComponent,
      baseValue: analysis.baseValue || 0,
      basePaymentTerm: analysis.basePaymentTerm,
      supplierValues,
      paymentTerms: analysis.costComponent === 'Payment Terms' ? paymentTerms : undefined,
      isRanking: analysis.isRanking,
      unit: analysis.unit,
    };
  });
}
