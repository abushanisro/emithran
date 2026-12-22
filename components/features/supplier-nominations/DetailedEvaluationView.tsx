'use client';

import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  ArrowLeft,
  Save,
  TrendingUp,
  BarChart3,
  Zap,
  DollarSign,
  Edit,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import {
  getCapabilityScores,
  initializeCapabilityScores,
  batchUpdateCapabilityScores,
  transformCapabilityDataToTable,
  type CapabilityCriteria,
  type BatchCapabilityUpdate,
} from '@/lib/api/capability-scoring';
import { useSupplierNomination } from '@/lib/api/hooks/useSupplierNominations';
import {
  Recommendation,
  getRiskLevelColor,
  getRecommendationColor,
  type VendorEvaluation,
  type NominationCriteria,
} from '@/lib/api/supplier-nominations';
import {
  getVendorRatingOverallScores,
  type VendorRatingOverallScores,
} from '@/lib/api/vendor-rating-matrix';

import { CostCompetencyAnalysis } from './CostCompetencyAnalysis';
import { SupplierEvaluationDashboard } from './SupplierEvaluationDashboard';
import { toneClasses } from './tone';
import { VendorRatingEngine } from './VendorRatingEngine';

interface DetailedEvaluationViewProps {
  evaluation: VendorEvaluation;
  criteria: NominationCriteria[];
  vendor?: any;
  nominationId: string;
  onBack: () => void;
}

interface CapabilityTabCriteria {
  id: string;
  name: string;
  maxScore: number;
  scores: number[];
}

interface CapabilityTabState {
  criteria: CapabilityTabCriteria[];
  suppliers: string[];
}

export function DetailedEvaluationView({
  evaluation,
  vendor,
  nominationId,
  onBack,
}: DetailedEvaluationViewProps) {
  const [activeTab, setActiveTab] = useState<
    'dashboard' | 'capability' | 'rating' | 'cost'
  >('dashboard');

  const [capabilityScores, setCapabilityScores] = useState<CapabilityTabState>({
    criteria: [],
    suppliers: [],
  });

  const [capabilityData, setCapabilityData] = useState<CapabilityCriteria[]>([]);
  const [isLoadingCapability, setIsLoadingCapability] = useState(false);
  const [isEditingCapability, setIsEditingCapability] = useState(false);
  const [editingCapabilityScores, setEditingCapabilityScores] = useState<
    Record<string, Record<string, number>>
  >({});
  const [isSavingCapability, setIsSavingCapability] = useState(false);

  const [ratingEngineScores, setRatingEngineScores] = useState<VendorRatingOverallScores>(
    {
      sectionWiseCapability: 0,
      riskMitigation: 0,
      totalMinorNC: 0,
      totalMajorNC: 0,
      totalRecords: 0,
    },
  );
  const [costAnalysisScore, setCostAnalysisScore] = useState(0);

  const { data: fullNomination } = useSupplierNomination(nominationId);

  const handleCostDataUpdate = React.useCallback(
    (data: any) => {
      if (data && Array.isArray(data)) {
        const currentVendorIndex =
          fullNomination?.vendorEvaluations?.findIndex(
            (v) => v.vendorId === evaluation.vendorId,
          ) || 0;

        const netPriceRow = data.find(
          (item: any) => item.costComponent === 'Net Price/unit',
        );
        const developmentCostRow = data.find(
          (item: any) => item.costComponent === 'Development cost',
        );
        const leadTimeRow = data.find(
          (item: any) => item.costComponent === 'Lead Time Days',
        );

        if (netPriceRow && developmentCostRow && leadTimeRow) {
          const vendorNetPrice = netPriceRow.supplierValues?.[currentVendorIndex] || 0;
          const baseNetPrice = netPriceRow.baseValue || 0;

          const vendorDevCost =
            developmentCostRow.supplierValues?.[currentVendorIndex] || 0;
          const baseDevCost = developmentCostRow.baseValue || 0;

          const vendorLeadTime = leadTimeRow.supplierValues?.[currentVendorIndex] || 0;
          const baseLeadTime = leadTimeRow.baseValue || 0;

          const netPriceScore =
            baseNetPrice > 0
              ? Math.max(0, ((baseNetPrice - vendorNetPrice) / baseNetPrice) * 100 + 100)
              : 100;
          const devCostScore =
            baseDevCost > 0
              ? Math.max(0, ((baseDevCost - vendorDevCost) / baseDevCost) * 100 + 100)
              : 100;
          const leadTimeScore =
            baseLeadTime > 0
              ? Math.max(0, ((baseLeadTime - vendorLeadTime) / baseLeadTime) * 100 + 100)
              : 100;

          const weightedScore =
            netPriceScore * 0.3333 + devCostScore * 0.3333 + leadTimeScore * 0.3334;

          const finalScore = Math.max(0, Math.min(100, weightedScore));

          setCostAnalysisScore(finalScore);
        } else {
          const totalScoreRow = data.find(
            (item: any) => item.costComponent === 'Total Score',
          );
          if (totalScoreRow && totalScoreRow.supplierValues) {
            const totalScore = totalScoreRow.supplierValues[currentVendorIndex] || 0;
            const numVendors = totalScoreRow.supplierValues.length;
            const scorePercentage =
              totalScore > 0
                ? Math.max(
                    0,
                    Math.min(100, ((numVendors - totalScore + 1) / numVendors) * 100),
                  )
                : 0;
            setCostAnalysisScore(scorePercentage);
          }
        }
      }
    },
    [fullNomination?.vendorEvaluations, evaluation.vendorId],
  );

  useEffect(() => {
    const loadRatingEngineScores = async () => {
      if (!nominationId || !evaluation.vendorId) return;

      try {
        const scores = await getVendorRatingOverallScores(
          nominationId,
          evaluation.vendorId,
        );
        setRatingEngineScores(scores);
      } catch (error) {
        console.error('Failed to load rating engine scores:', error);
      }
    };

    loadRatingEngineScores();
  }, [nominationId, evaluation.vendorId]);

  useEffect(() => {
    const loadCapabilityScores = async () => {
      if (
        !fullNomination?.vendorEvaluations ||
        fullNomination.vendorEvaluations.length === 0 ||
        !nominationId
      ) {
        return;
      }

      if (capabilityData.length > 0) {
        return;
      }

      setIsLoadingCapability(true);
      try {
        let data = await getCapabilityScores(nominationId);

        if (!data || data.length === 0) {
          await initializeCapabilityScores(nominationId);
          data = await getCapabilityScores(nominationId);
        }

        setCapabilityData(data);

        const vendors = fullNomination.vendorEvaluations.map((v, index) => ({
          id: v.vendorId,
          name: v.vendorName || `Supplier -${index + 1}`,
        }));

        if (data && data.length > 0) {
          const tableData = transformCapabilityDataToTable(data, vendors);
          setCapabilityScores(tableData as CapabilityTabState);
        } else {
          setCapabilityScores({
            suppliers: vendors.map((v) => v.name),
            criteria: [],
          });
        }
      } catch (error) {
        console.error('Failed to load capability scores:', error);
        setCapabilityScores({
          suppliers: fullNomination.vendorEvaluations.map(
            (v, index) => v.vendorName || `Supplier -${index + 1}`,
          ),
          criteria: [],
        });
      } finally {
        setIsLoadingCapability(false);
      }
    };

    loadCapabilityScores();
  }, [fullNomination, nominationId]);

  const updateCapabilityScoreLocal = (criteriaIndex: number, newScore: number) => {
    if (!fullNomination?.vendorEvaluations || !capabilityData[criteriaIndex]) {
      return;
    }

    const criteria = capabilityData[criteriaIndex];
    const criteriaId = criteria.criteriaId;
    const currentVendorId = evaluation.vendorId;

    if (!criteriaId || !currentVendorId) {
      return;
    }

    const validScore = Math.min(Math.max(0, newScore), criteria.maxScore || 100);

    setEditingCapabilityScores((prev) => ({
      ...prev,
      [criteriaId]: {
        ...prev[criteriaId],
        [currentVendorId]: validScore,
      },
    }));
  };

  const getCriteriaName = (criteriaIndex: number): string => {
    const criteria = capabilityData[criteriaIndex];
    return criteria?.criteriaName || 'Unnamed Criteria';
  };

  const saveCapabilityScores = async () => {
    if (!fullNomination?.vendorEvaluations) {
      toast.error('No vendor data available');
      return;
    }

    if (Object.keys(editingCapabilityScores).length === 0) {
      toast.error('No changes to save');
      return;
    }

    setIsSavingCapability(true);

    try {
      const updates: BatchCapabilityUpdate[] = [];

      for (const [criteriaId, vendorScores] of Object.entries(editingCapabilityScores)) {
        for (const [vendorId, score] of Object.entries(vendorScores)) {
          updates.push({
            criteriaId,
            vendorId,
            score,
          });
        }
      }

      if (updates.length > 0) {
        await batchUpdateCapabilityScores(nominationId, updates);
      }

      const refreshedData = await getCapabilityScores(nominationId);
      setCapabilityData(refreshedData);

      if (fullNomination?.vendorEvaluations) {
        const vendors = fullNomination.vendorEvaluations.map((v, index) => ({
          id: v.vendorId,
          name: v.vendorName || `Supplier ${index + 1}`,
        }));

        if (refreshedData && refreshedData.length > 0) {
          const refreshedTableData = transformCapabilityDataToTable(
            refreshedData,
            vendors,
          );
          setCapabilityScores(refreshedTableData as CapabilityTabState);
        }
      }

      setEditingCapabilityScores({});
      setIsEditingCapability(false);

      toast.success(`Successfully saved ${updates.length} score changes`);
    } catch (error) {
      console.error('Failed to save capability scores:', error);

      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      if (errorMessage.includes('token') || errorMessage.includes('401')) {
        toast.error('Session expired. Please refresh the page and try again.');
      } else if (
        errorMessage.includes('network') ||
        errorMessage.includes('fetch') ||
        errorMessage.includes('Failed to fetch')
      ) {
        toast.error('Network error. Please check your connection and try again.');
      } else if (errorMessage.includes('Backend server is not running')) {
        toast.error('Backend server is unavailable. Please try again later.');
      } else {
        toast.error(`Failed to save scores: ${errorMessage}`);
      }
    } finally {
      setIsSavingCapability(false);
    }
  };

  const cancelCapabilityEditing = () => {
    setEditingCapabilityScores({});
    setIsEditingCapability(false);
  };

  const getCurrentCapabilityScore = (criteriaIndex: number): number => {
    if (!fullNomination?.vendorEvaluations || !capabilityData[criteriaIndex]) {
      return 0;
    }

    const criteria = capabilityData[criteriaIndex];
    const criteriaId = criteria.criteriaId;
    const currentVendorId = evaluation.vendorId;

    if (!criteriaId || !currentVendorId) {
      return 0;
    }

    return (
      editingCapabilityScores[criteriaId]?.[currentVendorId] ??
      criteria.vendorScores?.[currentVendorId] ??
      0
    );
  };

  const renderCapabilityTab = () => {
    if (isLoadingCapability) {
      return (
        <div className="flex justify-center items-center h-64">
          <div className="text-foreground">Loading capability scores...</div>
        </div>
      );
    }

    const currentVendorTotal = capabilityScores.criteria.reduce(
      (sum, _criteria, criteriaIndex) => {
        const currentScore = getCurrentCapabilityScore(criteriaIndex);
        return sum + currentScore;
      },
      0,
    );
    const maxTotal = capabilityScores.criteria.reduce(
      (sum, _criteria) => sum + (_criteria.maxScore || 0),
      0,
    );

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-end gap-4">
          <div className="flex items-center gap-2">
            {isEditingCapability ? (
              <>
                {Object.keys(editingCapabilityScores).length > 0 && (
                  <Badge
                    variant="secondary"
                    className="bg-warning/10 text-warning border-warning/30"
                  >
                    {Object.values(editingCapabilityScores).reduce(
                      (count, vendorScores) => count + Object.keys(vendorScores).length,
                      0,
                    )}{' '}
                    unsaved changes
                  </Badge>
                )}
                <Button
                  onClick={saveCapabilityScores}
                  disabled={
                    isSavingCapability ||
                    Object.keys(editingCapabilityScores).length === 0
                  }
                  className="bg-success hover:bg-success/90 text-success-foreground"
                  size="sm"
                >
                  {isSavingCapability ? (
                    <>
                      <Save className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4 mr-2" />
                      Save Changes
                    </>
                  )}
                </Button>
                <Button
                  onClick={cancelCapabilityEditing}
                  disabled={isSavingCapability}
                  variant="outline"
                  size="sm"
                  className="border-border text-foreground/80 hover:bg-accent"
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                onClick={() => setIsEditingCapability(true)}
                variant="outline"
                size="sm"
                className="border-border text-foreground/80 hover:bg-accent"
              >
                <Edit className="h-4 w-4 mr-2" />
                Edit Scores
              </Button>
            )}
          </div>
        </div>

        <Card className="bg-card border-border shadow-lg">
          <CardContent className="p-0">
            <div className="overflow-x-auto min-w-full">
              <div className="grid grid-cols-3 bg-card border-b border-border sticky top-0">
                <div className="text-foreground font-semibold py-4 px-6 text-left">
                  CRITERIA
                </div>
                <div className="text-foreground font-semibold py-4 px-4 text-center">
                  Max Score
                </div>
                <div className="text-foreground font-semibold py-4 px-4 text-center">
                  Current Score
                </div>
              </div>

              <div className="bg-card">
                {capabilityData.length === 0 ? (
                  <div className="grid grid-cols-1 text-center py-8 text-muted-foreground border-b border-border">
                    <div>
                      No capability criteria available.
                      <br />
                      <span className="text-sm">
                        Initialize capability scoring to get started.
                      </span>
                      <Button
                        onClick={async () => {
                          try {
                            await initializeCapabilityScores(nominationId);
                            window.location.reload();
                          } catch (error) {
                            toast.error('Failed to initialize capability scoring');
                          }
                        }}
                        className="mt-4 bg-brand-600 hover:bg-brand-700 text-white"
                        size="sm"
                      >
                        Initialize Capability Scoring
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {capabilityData.map((criteria, criteriaIndex) => (
                      <div
                        key={criteriaIndex}
                        className="grid grid-cols-3 border-b border-border hover:bg-accent/50"
                      >
                        <div className="text-foreground py-4 px-6 font-medium wrap-break-word">
                          <span>{getCriteriaName(criteriaIndex)}</span>
                        </div>
                        <div className="text-foreground text-center py-4 px-4 font-medium">
                          {criteria.maxScore || 0}
                        </div>
                        <div className="text-center py-4 px-4 flex justify-center items-center">
                          {isEditingCapability ? (
                            <Input
                              type="number"
                              min="0"
                              max={criteria.maxScore || 100}
                              step="1"
                              value={getCurrentCapabilityScore(criteriaIndex)}
                              onChange={(e) =>
                                updateCapabilityScoreLocal(
                                  criteriaIndex,
                                  parseInt(e.target.value) || 0,
                                )
                              }
                              className="w-20 h-10 text-center bg-muted border-border text-foreground hover:bg-accent focus:bg-accent focus:border-primary/40"
                            />
                          ) : (
                            <span className="text-foreground font-medium text-lg">
                              {getCurrentCapabilityScore(criteriaIndex)}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}

                    <div className="grid grid-cols-3 border-b-2 border-border bg-card">
                      <div className="text-foreground font-bold py-4 px-6">
                        Total Score
                      </div>
                      <div className="text-foreground text-center font-bold py-4 px-4">
                        {maxTotal}
                      </div>
                      <div className="text-foreground text-center font-bold py-4 px-4">
                        {currentVendorTotal?.toFixed(1) || 0}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  };

  return (
    <div className="animate-fade-in">
      <div className="space-y-6">
        <div className="flex justify-between items-start">
          <div className="flex items-center gap-4">
            <Button
              variant="outline"
              size="sm"
              onClick={onBack}
              className="border-border text-foreground/80 hover:bg-accent"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Overview
            </Button>
            <div>
              <h1 className="text-2xl font-bold text-foreground">
                {vendor?.name || 'Vendor Evaluation'}
              </h1>
              <div className="flex items-center gap-3 mt-2">
                <Badge
                  variant="outline"
                  className={toneClasses(
                    getRecommendationColor(
                      evaluation.recommendation || Recommendation.PENDING,
                    ),
                  )}
                >
                  {evaluation.recommendation?.toUpperCase() || 'PENDING'}
                </Badge>
                <Badge variant="secondary">{evaluation.vendorType.toUpperCase()}</Badge>
                <Badge
                  variant="outline"
                  className={toneClasses(getRiskLevelColor(evaluation.riskLevel))}
                >
                  {evaluation.riskLevel.toUpperCase()} RISK
                </Badge>
              </div>
            </div>
          </div>

          <div className="text-right">
            <div className="text-3xl font-bold text-foreground">
              {(() => {
                if (activeTab === 'capability' && capabilityScores.criteria.length > 0) {
                  const totalActualScore = capabilityScores.criteria.reduce(
                    (sum, _criteria, criteriaIndex) => {
                      const currentScore = getCurrentCapabilityScore(criteriaIndex);
                      return sum + currentScore;
                    },
                    0,
                  );
                  const totalMaxScore = capabilityScores.criteria.reduce(
                    (sum, criteria) => sum + (criteria.maxScore || 0),
                    0,
                  );

                  const capabilityPercentage =
                    totalMaxScore > 0 ? (totalActualScore / totalMaxScore) * 100 : 0;
                  return capabilityPercentage.toFixed(1);
                } else if (activeTab === 'dashboard') {
                  const capabilityWeight = 0.4;
                  const ratingWeight = 0.4;
                  const costWeight = 0.2;

                  let capabilityScore = 0;
                  if (capabilityScores.criteria.length > 0) {
                    const totalActual = capabilityScores.criteria.reduce(
                      (sum, _criteria, criteriaIndex) => {
                        return sum + getCurrentCapabilityScore(criteriaIndex);
                      },
                      0,
                    );
                    const totalMax = capabilityScores.criteria.reduce(
                      (sum, criteria) => sum + (criteria.maxScore || 0),
                      0,
                    );
                    capabilityScore = totalMax > 0 ? (totalActual / totalMax) * 100 : 0;
                  }

                  const ratingScore =
                    ratingEngineScores.sectionWiseCapability * 0.6 +
                    ratingEngineScores.riskMitigation * 0.4;

                  const costScore = costAnalysisScore;

                  const overallScore =
                    capabilityScore * capabilityWeight +
                    ratingScore * ratingWeight +
                    costScore * costWeight;

                  return overallScore.toFixed(1);
                } else if (activeTab === 'cost') {
                  return costAnalysisScore.toFixed(1);
                } else if (activeTab === 'rating') {
                  const ratingScore =
                    ratingEngineScores.sectionWiseCapability * 0.6 +
                    ratingEngineScores.riskMitigation * 0.4;
                  return ratingScore.toFixed(1);
                } else {
                  const capabilityWeight = 0.4;
                  const ratingWeight = 0.4;
                  const costWeight = 0.2;

                  let capabilityScore = 0;
                  if (capabilityScores.criteria.length > 0) {
                    const totalActual = capabilityScores.criteria.reduce(
                      (sum, _criteria, criteriaIndex) => {
                        return sum + getCurrentCapabilityScore(criteriaIndex);
                      },
                      0,
                    );
                    const totalMax = capabilityScores.criteria.reduce(
                      (sum, criteria) => sum + (criteria.maxScore || 0),
                      0,
                    );
                    capabilityScore = totalMax > 0 ? (totalActual / totalMax) * 100 : 0;
                  }

                  const ratingScore =
                    ratingEngineScores.sectionWiseCapability * 0.6 +
                    ratingEngineScores.riskMitigation * 0.4;
                  const costScore = costAnalysisScore;

                  const overallScore =
                    capabilityScore * capabilityWeight +
                    ratingScore * ratingWeight +
                    costScore * costWeight;

                  return overallScore.toFixed(1);
                }
              })()}
              %
            </div>
            <div className="text-sm text-muted-foreground">
              {activeTab === 'capability'
                ? 'Capability Score'
                : activeTab === 'dashboard'
                  ? 'Overall Score'
                  : activeTab === 'cost'
                    ? 'Cost Analysis Score'
                    : activeTab === 'rating'
                      ? 'Rating Engine Score'
                      : 'Overall Score'}
            </div>
          </div>
        </div>

        <div className="border-b border-border">
          <nav className="flex space-x-8">
            {[
              { id: 'dashboard', label: 'Overview', icon: BarChart3 },
              { id: 'cost', label: 'Cost Analysis', icon: DollarSign },
              { id: 'rating', label: 'Rating Engine', icon: Zap },
              { id: 'capability', label: 'Capability', icon: TrendingUp },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`flex items-center gap-2 py-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === tab.id
                      ? 'border-primary/40 text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground/80 hover:border-border'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="py-6">
          {activeTab === 'dashboard' && (
            <SupplierEvaluationDashboard
              supplierId={evaluation.vendorId}
              nominationId={nominationId}
              costScore={costAnalysisScore}
              ratingEngineScore={
                ratingEngineScores.sectionWiseCapability * 0.6 +
                ratingEngineScores.riskMitigation * 0.4
              }
              capabilityScore={
                capabilityScores.criteria.length > 0
                  ? (capabilityScores.criteria.reduce((sum, _criteria, criteriaIndex) => {
                      return sum + getCurrentCapabilityScore(criteriaIndex);
                    }, 0) /
                      capabilityScores.criteria.reduce(
                        (sum, criteria) => sum + (criteria.maxScore || 0),
                        0,
                      )) *
                    100
                  : 0
              }
            />
          )}
          {activeTab === 'capability' && renderCapabilityTab()}
          {activeTab === 'rating' && (
            <VendorRatingEngine
              vendorId={evaluation.vendorId}
              vendorName={vendor?.name}
              nominationId={nominationId}
              onScoreUpdate={async (_scores) => {
                try {
                  const updatedScores = await getVendorRatingOverallScores(
                    nominationId,
                    evaluation.vendorId,
                  );
                  setRatingEngineScores(updatedScores);
                } catch (error) {
                  console.error('Failed to refresh rating engine scores:', error);
                }
              }}
            />
          )}
          {activeTab === 'cost' && (
            <CostCompetencyAnalysis
              nominationId={nominationId}
              vendors={
                fullNomination?.vendorEvaluations
                  ? fullNomination.vendorEvaluations.map((v) => ({
                      id: v.vendorId,
                      name: v.vendorName || `Vendor ${v.vendorId.slice(-4)}`,
                    }))
                  : []
              }
              onDataUpdate={handleCostDataUpdate}
              {...(fullNomination?.projectId !== undefined
                ? { projectId: fullNomination.projectId }
                : {})}
              {...(fullNomination?.bomParts !== undefined
                ? { nominationBomParts: fullNomination.bomParts }
                : {})}
            />
          )}
        </div>
      </div>
    </div>
  );
}
