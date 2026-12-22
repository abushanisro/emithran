import { apiClient } from './client';

export enum NominationType {
  OEM = 'oem',
  MANUFACTURER = 'manufacturer',
  HYBRID = 'hybrid',
}

export enum NominationStatus {
  DRAFT = 'draft',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum VendorType {
  OEM = 'oem',
  MANUFACTURER = 'manufacturer',
  HYBRID = 'hybrid',
}

export enum Recommendation {
  APPROVED = 'approved',
  CONDITIONAL = 'conditional',
  REJECTED = 'rejected',
  PENDING = 'pending',
}

export enum RiskLevel {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  CRITICAL = 'critical',
}

export interface CreateSupplierNominationData {
  nominationName: string;
  description?: string;
  nominationType: NominationType;
  projectId: string;
  evaluationGroupId?: string;
  rfqTrackingId?: string;
  vendorIds?: string[];
  bomParts?: Array<{
    bomItemId: string;
    bomItemName: string;
    partNumber?: string;
    material?: string;
    quantity: number;
    vendorIds: string[];
  }>;
}

export interface UpdateVendorEvaluationData {
  vendorType?: VendorType;
  recommendation?: Recommendation;
  riskLevel?: RiskLevel;
  riskMitigationPercentage?: number;
  minorNcCount?: number;
  majorNcCount?: number;
  capabilityPercentage?: number;
  technicalFeasibilityScore?: number;
  evaluationNotes?: string;
  technicalDiscussion?: string;
}

export interface CreateEvaluationScoreData {
  criteriaId: string;
  score: number;
  evidenceText?: string;
  assessorNotes?: string;
}

export interface NominationCriteria {
  id: string;
  criteriaName: string;
  criteriaCategory: string;
  weightPercentage: number;
  maxScore: number;
  displayOrder: number;
  isMandatory: boolean;
  createdAt: Date;
}

export interface EvaluationScore {
  id: string;
  criteriaId: string;
  score: number;
  maxPossibleScore: number;
  weightedScore: number;
  evidenceText?: string;
  assessorNotes?: string;
  assessedAt: Date;
}

export interface VendorEvaluation {
  id: string;
  vendorId: string;
  vendorName: string;
  supplierCode?: string;
  vendorType: VendorType;
  overallScore: number;
  overallRank?: number;
  recommendation?: Recommendation;
  riskLevel: RiskLevel;
  riskMitigationPercentage: number;
  minorNcCount: number;
  majorNcCount: number;
  capabilityPercentage: number;
  technicalFeasibilityScore: number;
  evaluationNotes?: string;
  technicalDiscussion?: string;
  scores: EvaluationScore[];
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplierNomination {
  id: string;
  nominationName: string;
  description?: string;
  nominationType: NominationType;
  projectId: string;
  evaluationGroupId?: string;
  rfqTrackingId?: string;
  status: NominationStatus;
  criteria: NominationCriteria[];
  vendorEvaluations: VendorEvaluation[];
  bomParts?: Array<{
    bomItemId: string;
    bomItemName: string;
    partNumber?: string;
    material?: string;
    quantity: number;
    vendorIds: string[];
  }>;
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;
  approvedAt?: Date;
}

export interface SupplierNominationSummary {
  id: string;
  nominationName: string;
  nominationType: NominationType;
  status: NominationStatus;
  vendorCount: number;
  completionPercentage: number;
  bomPartsCount?: number;
  createdAt: Date;
}

export async function createSupplierNomination(
  data: CreateSupplierNominationData,
): Promise<SupplierNomination> {
  const response = await apiClient.post('/supplier-nominations', data);
  return response;
}

export async function getSupplierNominationsByProject(
  projectId: string,
): Promise<SupplierNominationSummary[]> {
  const response = await apiClient.get(`/supplier-nominations/project/${projectId}`);
  return Array.isArray(response) ? response : [];
}

export async function getSupplierNomination(
  nominationId: string,
): Promise<SupplierNomination> {
  const response = await apiClient.get(`/supplier-nominations/${nominationId}`);
  if (!response) {
    throw new Error(`Nomination ${nominationId} not found`);
  }
  return response;
}

export async function updateVendorEvaluation(
  evaluationId: string,
  data: UpdateVendorEvaluationData,
): Promise<VendorEvaluation> {
  const response = await apiClient.put(
    `/supplier-nominations/evaluations/${evaluationId}`,
    data,
  );
  return response;
}

export async function updateEvaluationScores(
  evaluationId: string,
  scores: CreateEvaluationScoreData[],
): Promise<EvaluationScore[]> {
  const response = await apiClient.put(
    `/supplier-nominations/evaluations/${evaluationId}/scores`,
    scores,
  );
  return response || [];
}

export async function addVendorsToNomination(
  nominationId: string,
  vendorIds: string[],
): Promise<VendorEvaluation[]> {
  const response = await apiClient.post(`/supplier-nominations/${nominationId}/vendors`, {
    vendorIds,
  });
  return response || [];
}

export async function completeSupplierNomination(
  nominationId: string,
): Promise<SupplierNomination> {
  const response = await apiClient.post(`/supplier-nominations/${nominationId}/complete`);
  if (!response) {
    throw new Error(`Failed to complete nomination ${nominationId}`);
  }
  return response;
}

export async function deleteSupplierNomination(nominationId: string): Promise<void> {
  await apiClient.delete(`/supplier-nominations/${nominationId}`);
}

export async function updateSupplierNomination(
  nominationId: string,
  data: Partial<
    Pick<
      CreateSupplierNominationData,
      'nominationName' | 'description' | 'nominationType'
    >
  >,
): Promise<SupplierNomination> {
  const response = await apiClient.put(`/supplier-nominations/${nominationId}`, data);
  return response;
}

export function getStatusColor(status: NominationStatus): string {
  switch (status) {
    case NominationStatus.DRAFT:
      return 'gray';
    case NominationStatus.IN_PROGRESS:
      return 'blue';
    case NominationStatus.COMPLETED:
      return 'green';
    case NominationStatus.APPROVED:
      return 'emerald';
    case NominationStatus.REJECTED:
      return 'red';
    default:
      return 'gray';
  }
}

export function getStatusText(status: NominationStatus): string {
  switch (status) {
    case NominationStatus.DRAFT:
      return 'Draft';
    case NominationStatus.IN_PROGRESS:
      return 'In Progress';
    case NominationStatus.COMPLETED:
      return 'Completed';
    case NominationStatus.APPROVED:
      return 'Approved';
    case NominationStatus.REJECTED:
      return 'Rejected';
    default:
      return 'Unknown';
  }
}

export function getRiskLevelColor(riskLevel: RiskLevel): string {
  switch (riskLevel) {
    case RiskLevel.LOW:
      return 'green';
    case RiskLevel.MEDIUM:
      return 'yellow';
    case RiskLevel.HIGH:
      return 'orange';
    case RiskLevel.CRITICAL:
      return 'red';
    default:
      return 'gray';
  }
}

export function getRecommendationColor(recommendation: Recommendation): string {
  switch (recommendation) {
    case Recommendation.APPROVED:
      return 'green';
    case Recommendation.CONDITIONAL:
      return 'yellow';
    case Recommendation.REJECTED:
      return 'red';
    case Recommendation.PENDING:
      return 'gray';
    default:
      return 'gray';
  }
}

function resetApiCircuitBreaker(): void {
  try {
    apiClient.resetCircuitBreaker();
  } catch (error) {
    // Failed to reset circuit breaker
  }
}

function getApiCircuitBreakerStatus() {
  try {
    const metrics = apiClient.getCircuitBreakerMetrics();
    return metrics;
  } catch (error) {
    return undefined;
  }
}

if (typeof window !== 'undefined') {
  (window as any).resetApiCircuitBreaker = resetApiCircuitBreaker;
  (window as any).getApiCircuitBreakerStatus = getApiCircuitBreakerStatus;
}

export function getNominationTypeLabel(type: NominationType): string {
  switch (type) {
    case NominationType.OEM:
      return 'OEM';
    case NominationType.MANUFACTURER:
      return 'Manufacturer';
    case NominationType.HYBRID:
      return 'Hybrid';
    default:
      return 'Unknown';
  }
}

export interface FactorWeights {
  costFactor: number;
  developmentCostFactor: number;
  leadTimeFactor: number;
}

export async function getFactorWeights(nominationId: string): Promise<FactorWeights> {
  try {
    const response = await apiClient.get(
      `/supplier-nominations/${nominationId}/factor-weights`,
    );
    return response;
  } catch (error) {
    throw error;
  }
}

export interface SupplierRanking {
  vendorId: string;
  vendorName?: string;
  costRank: number;
  developmentCostRank: number;
  leadTimeRank: number;
  totalScore: number;
  overallRank: number;
}

export interface ApprovedVendor {
  vendorId: string;
  vendorName: string;
  supplierCode?: string;
  nominationId: string;
  nominationName: string;
  overallScore: number;
  recommendation: string;
  approvalDate?: string;
}

export interface PartWiseCostAnalysis {
  id: string;
  nominationId: string;
  bomItemId: string;
  vendorId: string;
  rawMaterialCost?: number;
  processCost?: number;
  overheadsProfit?: number;
  packingForwardingCost?: number;
  paymentTerms?: string;
  netPriceUnit?: number;
  developmentCost?: number;
  financialRisk?: number;
  costCompetencyScore?: number;
  leadTimeDays?: number;
  rankCost?: number;
  rankDevelopmentCost?: number;
  rankLeadTime?: number;
  totalScore?: number;
  overallRank?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface PartWiseCostBaseData {
  id: string;
  nominationId: string;
  bomItemId: string;
  baseRawMaterialCost?: number;
  baseProcessCost?: number;
  baseOverheadsProfit?: number;
  basePackingForwardingCost?: number;
  basePaymentTerms?: string;
  baseNetPriceUnit?: number;
  baseDevelopmentCost?: number;
  baseFinancialRisk?: number;
  baseCostCompetencyScore?: number;
  baseLeadTimeDays?: number;
  costFactorWeight?: number;
  developmentCostFactorWeight?: number;
  leadTimeFactorWeight?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface CreatePartWiseCostAnalysisData {
  nominationId: string;
  bomItemId: string;
  vendorId: string;
  rawMaterialCost?: number;
  processCost?: number;
  overheadsProfit?: number;
  packingForwardingCost?: number;
  paymentTerms?: string;
  netPriceUnit?: number;
  developmentCost?: number;
  financialRisk?: number;
  costCompetencyScore?: number;
  leadTimeDays?: number;
}

export interface CreatePartWiseCostBaseData {
  nominationId: string;
  bomItemId: string;
  baseRawMaterialCost?: number;
  baseProcessCost?: number;
  baseOverheadsProfit?: number;
  basePackingForwardingCost?: number;
  basePaymentTerms?: string;
  baseNetPriceUnit?: number;
  baseDevelopmentCost?: number;
  baseFinancialRisk?: number;
  baseCostCompetencyScore?: number;
  baseLeadTimeDays?: number;
  costFactorWeight?: number;
  developmentCostFactorWeight?: number;
  leadTimeFactorWeight?: number;
}

export interface BulkUpdatePartWiseCostAnalysisData {
  vendorCostData: CreatePartWiseCostAnalysisData[];
  baseData?: CreatePartWiseCostBaseData;
}

export async function getApprovedVendorsByBomPart(
  bomPartId: string,
  projectId?: string,
): Promise<ApprovedVendor[]> {
  try {
    const url = `/supplier-nominations/approved-vendors/bom-part/${bomPartId}`;
    const params = projectId ? { projectId } : {};
    const response = await apiClient.get(url, { params });
    return response || [];
  } catch (error) {
    throw error;
  }
}

export async function getPartWiseCostAnalysis(
  nominationId: string,
  bomItemId: string,
): Promise<{
  costAnalysis: PartWiseCostAnalysis[];
  baseData: PartWiseCostBaseData | null;
}> {
  try {
    const response = await apiClient.get(
      `/supplier-nominations/${nominationId}/part-cost-analyses/${bomItemId}`,
    );
    return response || { costAnalysis: [], baseData: null };
  } catch (error) {
    throw error;
  }
}

export async function initializePartWiseCostAnalysis(
  nominationId: string,
  bomItemId: string,
): Promise<void> {
  try {
    await apiClient.post(
      `/supplier-nominations/${nominationId}/part-cost-analyses/${bomItemId}`,
    );
  } catch (error) {
    throw error;
  }
}

export async function bulkUpdatePartWiseCostAnalysis(
  nominationId: string,
  bomItemId: string,
  updateData: BulkUpdatePartWiseCostAnalysisData,
): Promise<{
  costAnalysis: PartWiseCostAnalysis[];
  baseData: PartWiseCostBaseData | null;
}> {
  try {
    const response = await apiClient.put(
      `/supplier-nominations/${nominationId}/part-cost-analyses/${bomItemId}`,
      updateData,
    );
    return response || { costAnalysis: [], baseData: null };
  } catch (error) {
    throw error;
  }
}
