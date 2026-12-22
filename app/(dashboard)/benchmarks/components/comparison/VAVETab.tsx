'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Loader2 } from '@/components/ui/icons';
import { vaveApi } from '@/lib/api/vave';

import { itemCost, formatPrice } from '../../utils';

import type { BOMMetricEntry } from '../../types';

interface Props {
  bomMetrics: BOMMetricEntry[];
}

interface VAVEOpportunity {
  type: string;
  priority: 'High' | 'Medium' | 'Low';
  description: string;
  potential: string;
  action: string;
}

interface VAVEEntry {
  bom: BOMMetricEntry['bom'];
  opportunities: VAVEOpportunity[];
  costSavings: { type: string; savings: number }[];
  totalSavings: number;
  metrics: {
    totalParts: number;
    uniqueMaterials: number;
    highCostItems: number;
    makeVsBuyRatio: number;
  };
  aiInsights?: AIVAVEInsights;
}

interface AIVAVEInsights {
  specificOpportunities: {
    type: string;
    priority: 'Critical' | 'High' | 'Medium' | 'Low';
    description: string;
    costImpact: number;
    implementation: string;
    timeframe: string;
    confidence: number;
  }[];
  materialOptimization: {
    substitutions: { from: string; to: string; savings: number; reason: string }[];
    consolidations: { materials: string[]; potential: string; savings: number }[];
  };
  designOptimization: {
    partConsolidation: { parts: string[]; newDesign: string; savings: number }[];
    toleranceOptimization: { parts: string[]; suggestion: string; savings: number }[];
  };
  supplierOptimization: {
    makeVsBuyRecommendations: {
      part: string;
      current: string;
      recommended: string;
      savings: number;
      reason: string;
    }[];
    supplierConsolidation: { suggestion: string; savings: number }[];
  };
  totalPotentialSavings: number;
  confidence: number;
}

const analyzeVAVEWithAI = async (bomData: BOMMetricEntry): Promise<AIVAVEInsights> => {
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : undefined);
  const num = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  const bomAnalysis = {
    bomName: text(bomData.bom.name),
    totalParts: num(bomData.metrics.totalParts),
    totalCost: num(bomData.metrics.totalCost),
    totalWeight: num(bomData.metrics.totalWeight),
    makeVsBuy: {
      make: num(bomData.metrics.makeVsBuy?.make),
      buy: num(bomData.metrics.makeVsBuy?.buy),
    },
    items: (bomData.items || []).slice(0, 50).map((item) => ({
      name: text(item.name),
      partNumber: text(item.partNumber),
      material: text(item.material),
      quantity: num(item.quantity),
      unitCost: num(item.unitCost),
      totalCost: num(itemCost(item)),
      weight: num(item.weight || item.unitWeight),
      makeBuy: text(item.makeBuy),
      supplier: text(item.supplier),
      manufacturingProcess: text(item.manufacturingProcess),
      toleranceGrade: text(item.toleranceGrade),
      surfaceFinish: text(item.surfaceFinish),
      heatTreatment: text(item.heatTreatment),
    })),
  };

  return vaveApi.aiBomAnalysis<AIVAVEInsights>(bomAnalysis);
};

export function VAVETab({ bomMetrics }: Props) {
  const [aiInsights, setAiInsights] = useState<Map<string, AIVAVEInsights>>(new Map());
  const [loadingAI, setLoadingAI] = useState<Set<string>>(new Set());

  const handleAIAnalysis = async (bomData: BOMMetricEntry): Promise<boolean> => {
    setLoadingAI((prev) => new Set(prev).add(bomData.bom.id));
    try {
      const insights = await analyzeVAVEWithAI(bomData);
      setAiInsights((prev) => new Map(prev).set(bomData.bom.id, insights));
      return true;
    } catch (error) {
      toast.error(
        `AI insights for ${bomData.bom.name}: ${error instanceof Error ? error.message : 'failed'}`,
      );
      return false;
    } finally {
      setLoadingAI((prev) => {
        const next = new Set(prev);
        next.delete(bomData.bom.id);
        return next;
      });
    }
  };

  const analyzeAllWithAI = async () => {
    setAiInsights(new Map());

    for (const bd of bomMetrics) {
      if (!(await handleAIAnalysis(bd))) break;
    }
  };

  const vaveData: VAVEEntry[] = bomMetrics.map((bd) => {
    const items = bd.items ?? [];
    const opportunities: VAVEOpportunity[] = [];
    const costSavings: { type: string; savings: number }[] = [];

    const uniqueMaterials = new Set(items.map((i) => i.material).filter(Boolean)).size;
    const highCostItems = items.filter((i) => itemCost(i) > 1000);
    const makeItems = items.filter((i) => i.makeBuy === 'make');
    const buyItems = items.filter((i) => i.makeBuy === 'buy');

    if (items.length > 20) {
      opportunities.push({
        type: 'Part Consolidation',
        priority: 'High',
        description: `Reduce ${items.length} total parts`,
        potential: 'Medium',
        action: 'Review similar components for combination',
      });
      costSavings.push({ type: 'Part Reduction', savings: items.length * 50 });
    }
    if (uniqueMaterials > 5) {
      opportunities.push({
        type: 'Material Standardization',
        priority: 'Medium',
        description: `Standardize ${uniqueMaterials} materials`,
        potential: 'High',
        action: 'Evaluate material substitution for volume benefits',
      });
      costSavings.push({ type: 'Material Std.', savings: uniqueMaterials * 200 });
    }
    if (highCostItems.length > 0) {
      opportunities.push({
        type: 'High-Cost Item Review',
        priority: 'High',
        description: `${highCostItems.length} items exceed $1000`,
        potential: 'High',
        action: 'Investigate alternative materials or suppliers',
      });
      costSavings.push({
        type: 'Cost Reduction',
        savings: highCostItems.reduce((s, i) => s + itemCost(i) * 0.1, 0),
      });
    }
    if (makeItems.length > buyItems.length * 3) {
      opportunities.push({
        type: 'Make vs Buy',
        priority: 'Medium',
        description: `${makeItems.length} make vs ${buyItems.length} buy parts`,
        potential: 'Medium',
        action: 'Evaluate outsourcing potential',
      });
      costSavings.push({
        type: 'Outsourcing',
        savings: (makeItems.length - buyItems.length) * 150,
      });
    }

    const entryAiInsights = aiInsights.get(bd.bom.id);
    return {
      bom: bd.bom,
      opportunities,
      costSavings,
      totalSavings: costSavings.reduce((s, c) => s + c.savings, 0),
      metrics: {
        totalParts: items.length,
        uniqueMaterials,
        highCostItems: highCostItems.length,
        makeVsBuyRatio: makeItems.length / (buyItems.length || 1),
      },
      ...(entryAiInsights !== undefined && { aiInsights: entryAiInsights }),
    };
  });

  const totalOpportunities = vaveData.reduce((s, v) => s + v.opportunities.length, 0);
  const totalPotential = vaveData.reduce((s, v) => s + v.totalSavings, 0);
  const aiTotalSavings = vaveData.reduce(
    (s, v) => s + (v.aiInsights?.totalPotentialSavings || 0),
    0,
  );
  const highestPriority = vaveData.reduce((max, v) =>
    v.opportunities.filter((o) => o.priority === 'High').length >
    max.opportunities.filter((o) => o.priority === 'High').length
      ? v
      : max,
  );

  return (
    <div className="space-y-6 mt-4">
      <Card className="bg-linear-to-br from-primary/10 via-card to-card border-primary/20 shadow-glow animate-pulse-subtle">
        <CardContent className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-semibold">AI-Powered VAVE Analysis</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Get precise, cost-effective optimization insights using AI
              </p>
            </div>
            <Button
              onClick={analyzeAllWithAI}
              disabled={loadingAI.size > 0}
              className="gap-2"
            >
              {loadingAI.size > 0 ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analyzing...
                </>
              ) : (
                'Analyze with AI'
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-4 bg-card/50 border-primary/20 hover:border-primary/40 transition-all card-hover">
          <h4 className="text-sm font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
            Total Opportunities
          </h4>
          <p className="text-2xl font-bold text-primary">{totalOpportunities}</p>
          <p className="text-xs text-muted-foreground/70">Rule-based analysis</p>
        </Card>
        <Card className="p-4 bg-card/50 border-success/20 hover:border-success/40 transition-all">
          <h4 className="text-sm font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
            Rule-Based Savings
          </h4>
          <p className="text-2xl font-bold text-success">{formatPrice(totalPotential)}</p>
          <p className="text-xs text-success/70">Estimated potential</p>
        </Card>
        <Card className="p-4 bg-card/50 border-primary/20 hover:border-primary/40 transition-all">
          <h4 className="text-sm font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
            AI Insights Savings
          </h4>
          <p className="text-2xl font-bold text-primary">{formatPrice(aiTotalSavings)}</p>
          <p className="text-xs text-primary/70">
            {aiInsights.size > 0
              ? `From ${aiInsights.size} BOM(s)`
              : 'Generate AI insights'}
          </p>
        </Card>
        <Card className="p-4 bg-card/50 border-destructive/20 hover:border-destructive/40 transition-all">
          <h4 className="text-sm font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
            Highest Priority
          </h4>
          <p className="text-2xl font-bold text-destructive">
            {highestPriority.bom.name}
          </p>
          <p className="text-xs text-destructive/70">Most opportunities</p>
        </Card>
      </div>

      {vaveData.map((v) => (
        <Card
          key={v.bom.id}
          className="bg-card/30 border-border/50 backdrop-blur-xs overflow-hidden"
        >
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>VAVE: {v.bom.name}</span>
              <div className="flex gap-2">
                <Badge variant="outline">{formatPrice(v.totalSavings)} rule-based</Badge>
                {v.aiInsights && (
                  <Badge variant="default" className="bg-brand-600">
                    {formatPrice(v.aiInsights.totalPotentialSavings)} AI insights
                  </Badge>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    handleAIAnalysis(bomMetrics.find((bd) => bd.bom.id === v.bom.id)!)
                  }
                  disabled={loadingAI.has(v.bom.id)}
                  className="ml-2 gap-1"
                >
                  {loadingAI.has(v.bom.id) && (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  )}
                  AI Analyze
                </Button>
              </div>
            </CardTitle>
            <CardDescription>
              {v.opportunities.length} rule-based opportunities
              {v.aiInsights &&
                ` + ${v.aiInsights.specificOpportunities.length} AI insights`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {v.opportunities.length > 0 ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-3 bg-secondary/30 rounded border border-border/50">
                  {(Object.entries(v.metrics) as [string, number][]).map(([key, val]) => (
                    <div key={key} className="text-center">
                      <div className="text-lg font-bold">
                        {Number.isInteger(val) ? val : val.toFixed(1)}
                      </div>
                      <div className="text-xs text-muted-foreground capitalize">
                        {key.replace(/([A-Z])/g, ' $1').trim()}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-3">
                  {v.opportunities.map((opp, i) => (
                    <div
                      key={i}
                      className={`p-4 rounded-lg border backdrop-blur-md transition-all ${
                        opp.priority === 'High'
                          ? 'bg-destructive/10 border-destructive/30 hover:bg-destructive/15'
                          : opp.priority === 'Medium'
                            ? 'bg-warning/10 border-warning/30 hover:bg-warning/15'
                            : 'bg-primary/10 border-primary/30 hover:bg-primary/15'
                      }`}
                    >
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold">{opp.type}</span>
                        </div>
                        <div className="flex gap-2">
                          <Badge
                            variant={
                              opp.priority === 'High'
                                ? 'destructive'
                                : opp.priority === 'Medium'
                                  ? 'default'
                                  : 'secondary'
                            }
                            className="text-xs"
                          >
                            {opp.priority}
                          </Badge>
                          <Badge variant="outline" className="text-xs">
                            {opp.potential} Impact
                          </Badge>
                        </div>
                      </div>
                      <p className="text-sm mb-1">{opp.description}</p>
                      <p className="text-xs text-muted-foreground">
                        <strong>Action:</strong> {opp.action}
                      </p>
                    </div>
                  ))}
                </div>

                {v.costSavings.length > 0 && (
                  <div className="p-4 bg-success/10 rounded-lg border border-success/20">
                    <h5 className="text-sm font-semibold mb-3 text-success">
                      Potential Cost Savings
                    </h5>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {v.costSavings.map((s, i) => (
                        <div key={i} className="flex justify-between">
                          <span className="text-success">{s.type}:</span>
                          <span className="font-medium text-success">
                            {formatPrice(s.savings)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 pt-3 border-t border-success/20 flex justify-between text-sm font-bold">
                      <span className="text-muted-foreground">Total Potential:</span>
                      <span className="text-success text-lg">
                        {formatPrice(v.totalSavings)}
                      </span>
                    </div>
                  </div>
                )}

                {v.aiInsights && (
                  <div className="border-t pt-4">
                    <h4 className="text-sm font-semibold mb-3">
                      AI Insights ({v.aiInsights.confidence}% confidence)
                    </h4>

                    <div className="space-y-3 mb-4">
                      {v.aiInsights.specificOpportunities.map((opp, i) => (
                        <div
                          key={i}
                          className={`p-4 rounded-lg border bg-linear-to-br transition-all hover:scale-[1.01] duration-200 ${
                            opp.priority === 'Critical'
                              ? 'from-destructive/20 to-destructive/10 border-destructive/40 shadow-[0_0_15px_-3px_rgba(239,68,68,0.3)]'
                              : opp.priority === 'High'
                                ? 'from-orange-500/20 to-orange-500/10 border-warning/40'
                                : opp.priority === 'Medium'
                                  ? 'from-primary/20 to-primary/10 border-primary/40 shadow-glow'
                                  : 'from-muted/20 to-muted/10 border-border'
                          }`}
                        >
                          <div className="flex justify-between items-start mb-2">
                            <div>
                              <h5 className="font-medium text-sm">{opp.type}</h5>
                              <Badge
                                variant={
                                  opp.priority === 'Critical' ? 'destructive' : 'default'
                                }
                                className="text-xs mt-1"
                              >
                                {opp.priority} • {formatPrice(opp.costImpact)}
                              </Badge>
                            </div>
                            <Badge variant="outline" className="text-xs">
                              {opp.confidence}% confident
                            </Badge>
                          </div>
                          <p className="text-sm mb-2">{opp.description}</p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                            <div>
                              <strong>Implementation:</strong> {opp.implementation}
                            </div>
                            <div>
                              <strong>Timeframe:</strong> {opp.timeframe}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {(v.aiInsights.materialOptimization.substitutions.length > 0 ||
                        v.aiInsights.materialOptimization.consolidations.length > 0) && (
                        <div className="p-4 bg-primary/5 rounded-lg border border-primary/20 hover:border-primary/40 transition-all">
                          <h6 className="text-xs font-bold mb-3 text-primary uppercase tracking-widest">
                            Material Optimization
                          </h6>
                          {v.aiInsights.materialOptimization.substitutions.map(
                            (sub, i) => (
                              <div
                                key={i}
                                className="text-xs mb-3 p-2 bg-background/40 rounded border border-border/50"
                              >
                                <div className="flex justify-between items-center mb-1">
                                  <span className="font-medium text-foreground">
                                    {sub.from} → {sub.to}
                                  </span>
                                  <span className="text-success font-bold">
                                    {formatPrice(sub.savings)}
                                  </span>
                                </div>
                                <span className="text-muted-foreground leading-relaxed">
                                  {sub.reason}
                                </span>
                              </div>
                            ),
                          )}
                          {v.aiInsights.materialOptimization.consolidations.map(
                            (con, i) => (
                              <div
                                key={i}
                                className="text-xs mb-1 flex justify-between items-center p-2 bg-background/40 rounded"
                              >
                                <span className="text-muted-foreground">
                                  Consolidate:{' '}
                                  <strong className="text-foreground">
                                    {con.materials.join(', ')}
                                  </strong>
                                </span>
                                <span className="text-success font-bold">
                                  {formatPrice(con.savings)}
                                </span>
                              </div>
                            ),
                          )}
                        </div>
                      )}

                      {(v.aiInsights.designOptimization.partConsolidation.length > 0 ||
                        v.aiInsights.designOptimization.toleranceOptimization.length >
                          0) && (
                        <div className="p-4 bg-primary/5 rounded-lg border border-primary/20 hover:border-primary/40 transition-all">
                          <h6 className="text-xs font-bold mb-3 text-primary uppercase tracking-widest">
                            Design Optimization
                          </h6>
                          {v.aiInsights.designOptimization.partConsolidation.map(
                            (con, i) => (
                              <div
                                key={i}
                                className="text-xs mb-3 p-2 bg-background/40 rounded border border-border/50"
                              >
                                <div className="flex justify-between items-center mb-1">
                                  <span className="font-medium text-foreground">
                                    Consolidate {con.parts.length} parts
                                  </span>
                                  <span className="text-success font-bold">
                                    {formatPrice(con.savings)}
                                  </span>
                                </div>
                                <span className="text-muted-foreground leading-relaxed">
                                  {con.newDesign}
                                </span>
                              </div>
                            ),
                          )}
                          {v.aiInsights.designOptimization.toleranceOptimization.map(
                            (tol, i) => (
                              <div
                                key={i}
                                className="text-xs mb-1 p-2 bg-background/40 rounded border border-border/50"
                              >
                                <div className="flex justify-between items-center mb-1">
                                  <span className="font-medium text-foreground">
                                    Tolerance Refinement
                                  </span>
                                  <span className="text-success font-bold">
                                    {formatPrice(tol.savings)}
                                  </span>
                                </div>
                                <span className="text-muted-foreground leading-relaxed">
                                  {tol.suggestion}
                                </span>
                              </div>
                            ),
                          )}
                        </div>
                      )}

                      {(v.aiInsights.supplierOptimization.makeVsBuyRecommendations
                        .length > 0 ||
                        v.aiInsights.supplierOptimization.supplierConsolidation.length >
                          0) && (
                        <div className="p-4 bg-success/5 rounded-lg border border-success/20 hover:border-success/40 transition-all">
                          <h6 className="text-xs font-bold mb-3 text-success uppercase tracking-widest">
                            Supplier Optimization
                          </h6>
                          {v.aiInsights.supplierOptimization.makeVsBuyRecommendations.map(
                            (rec, i) => (
                              <div
                                key={i}
                                className="text-xs mb-3 p-2 bg-background/40 rounded border border-border/50"
                              >
                                <div className="flex justify-between items-center mb-1">
                                  <span className="font-medium text-foreground">
                                    {rec.part}
                                  </span>
                                  <span className="text-success font-bold">
                                    {formatPrice(rec.savings)}
                                  </span>
                                </div>
                                <div className="text-muted-foreground mb-1">
                                  {rec.current} → {rec.recommended}
                                </div>
                                <span className="text-muted-foreground/80 leading-relaxed italic">
                                  {rec.reason}
                                </span>
                              </div>
                            ),
                          )}
                          {v.aiInsights.supplierOptimization.supplierConsolidation.map(
                            (con, i) => (
                              <div
                                key={i}
                                className="text-xs p-2 bg-background/40 rounded"
                              >
                                <div className="flex justify-between items-center">
                                  <span className="text-muted-foreground">
                                    {con.suggestion}
                                  </span>
                                  <span className="text-success font-bold">
                                    {formatPrice(con.savings)}
                                  </span>
                                </div>
                              </div>
                            ),
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mt-6 p-4 bg-linear-to-r from-primary/20 via-primary/5 to-brand-500/20 rounded-xl border border-primary/30 shadow-glow">
                      <div className="flex justify-between items-center">
                        <div>
                          <span className="text-sm font-bold text-primary uppercase tracking-wider">
                            AI Total Potential Savings
                          </span>
                          <p className="text-xs text-muted-foreground">
                            Based on cross-module optimization
                          </p>
                        </div>
                        <span className="text-2xl font-black text-primary">
                          {formatPrice(v.aiInsights.totalPotentialSavings)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-8 text-muted-foreground">
                <p className="text-sm font-semibold">Well Optimized BOM</p>
                <p className="text-xs">No major VAVE opportunities identified</p>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
