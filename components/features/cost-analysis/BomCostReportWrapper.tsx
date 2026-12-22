'use client';

import React, { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FileDown, RefreshCw } from '@/components/ui/icons';
import { Mark } from '@/components/ui/status-mark';
import { apiClient } from '@/lib/api/client';
import { BOM_ITEMS_PAGE_MAX, type BOMItem } from '@/lib/api/hooks/useBOMItems';
import { useCostData } from '@/lib/providers/cost-data-provider';
import { isCosted, type CostBreakdown } from '@/lib/services/cost-engine';
import { exportService } from '@/lib/services/export-service';

const UNKNOWN_COST_BREAKDOWN: CostBreakdown = {
  rawMaterialCost: null,
  processCost: null,
  toolingCost: null,
  packagingLogisticsCost: null,
  procuredPartsCost: null,
  sgaCost: null,
  profitAmount: null,
  totalCost: null,
  sellingPrice: null,
};

interface BomCostReportWrapperProps {
  bomId: string;
  bomName?: string;
}

const formatCurrency = (value: number | undefined | null) => {
  if (value === undefined || value === null || isNaN(value)) return '—';
  return `$${value.toFixed(2)}`;
};
const formatPercentage = (value: number | undefined | null) => {
  if (value === undefined || value === null || isNaN(value)) return '—';
  return `${value.toFixed(1)}%`;
};

export const BomCostReportWrapper: React.FC<BomCostReportWrapperProps> = ({
  bomId,
  bomName = 'Assembly',
}) => {
  const { getCostData, getAggregatedData, getError, calculateBomCosts, isCalculating } =
    useCostData();
  const [bomItems, setBomItems] = useState<BOMItem[]>([]);

  const costData = getCostData(bomId);
  const aggregated = getAggregatedData(bomId);
  const costError = getError(bomId);

  useEffect(() => {
    const fetchBomItems = async () => {
      try {
        const response = await apiClient.get<{
          items?: BOMItem[];
          data?: BOMItem[];
        } | null>(
          `/bom-items?bomId=${encodeURIComponent(bomId)}&limit=${BOM_ITEMS_PAGE_MAX}`,
        );
        const items: BOMItem[] = response?.items ?? response?.data ?? [];
        setBomItems(items);
      } catch (error) {
        console.error('Error fetching BOM items:', error);
        setBomItems([]);
      }
    };

    if (bomId) {
      fetchBomItems();
    }
  }, [bomId]);

  useEffect(() => {
    if (bomId && !costData && !costError && !isCalculating) {
      calculateBomCosts(bomId);
    }
  }, [bomId, costData, costError, isCalculating, calculateBomCosts]);

  if (isCalculating) {
    return (
      <Card>
        <CardContent className="py-8">
          <div className="flex items-center justify-center gap-3">
            <RefreshCw className="w-5 h-5 animate-spin text-primary" />
            <span className="text-muted-foreground">Calculating cost report...</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (costError) {
    return (
      <Card>
        <CardContent className="py-8">
          <div className="text-center">
            <p className="text-destructive font-medium mb-1">
              Cost report could not be loaded.
            </p>
            <p className="text-xs text-muted-foreground mb-3">{costError}</p>
            <Button variant="outline" size="sm" onClick={() => calculateBomCosts(bomId)}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!aggregated || !costData) {
    return (
      <Card>
        <CardContent className="py-8">
          <div className="text-center">
            <p className="text-muted-foreground mb-3">
              No cost data available for this BOM.
            </p>
            <Button variant="outline" size="sm" onClick={() => calculateBomCosts(bomId)}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Calculate Costs
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const handleExportToDraft = async () => {
    if (!aggregated || !costData) {
      return;
    }

    try {
      const format = await exportService.showExportDialog();
      if (format) {
        const exportData = exportService.prepareExportData(
          bomId,
          bomName,
          aggregated,
          costData,
          'Manufacturing Project',
        );
        await exportService.exportCostAnalysis(exportData, format);
      }
    } catch (error) {
      console.error('Export failed:', error);
    }
  };

  return (
    <div className="card border-l-4 border-l-primary shadow-md rounded-lg overflow-hidden">
      <div className="bg-primary py-3 px-4">
        <div className="flex items-center justify-between">
          <h6 className="m-0 font-semibold text-primary-foreground">
            Comprehensive Cost Report: {bomName}
          </h6>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="text-xs">
              {costData.filter(isCosted).length}/
              {bomItems.length > 0 ? bomItems.length : costData.length} Costed
            </Badge>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportToDraft}
              className="flex items-center gap-1 text-xs h-7"
            >
              <FileDown className="w-3 h-3" />
              Export Draft
            </Button>
          </div>
        </div>
      </div>

      <div className="bg-card p-6 space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-7 gap-3">
          <div className="bg-background p-3 rounded border border-border">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Raw Materials
              </span>
            </div>
            <div className="text-lg font-mono font-semibold">
              {formatCurrency(aggregated.totalRawMaterials)}
            </div>
          </div>

          <div className="bg-background p-3 rounded border border-border">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Process Costs
              </span>
            </div>
            <div className="text-lg font-mono font-semibold">
              {formatCurrency(aggregated.totalProcessCosts)}
            </div>
          </div>

          <div className="bg-background p-3 rounded border border-border">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Tooling & Fixtures
              </span>
            </div>
            <div className="text-lg font-mono font-semibold">
              {formatCurrency(aggregated.totalToolingCosts)}
            </div>
          </div>

          <div className="bg-background p-3 rounded border border-border">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Packaging & Logistics
              </span>
            </div>
            <div className="text-lg font-mono font-semibold">
              {formatCurrency(aggregated.totalPackagingLogistics)}
            </div>
          </div>

          <div className="bg-background p-3 rounded border border-border">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Procured Parts
              </span>
            </div>
            <div className="text-lg font-mono font-semibold">
              {formatCurrency(aggregated.totalProcuredParts)}
            </div>
          </div>

          <div className="bg-background p-3 rounded border-2 border-foreground">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Total Cost
              </span>
            </div>
            <div className="text-lg font-mono font-bold">
              {formatCurrency(aggregated.totalCost)}
            </div>
          </div>

          <div className="bg-background p-3 rounded border-2 border-foreground">
            <div className="mb-1">
              <span className="text-xs font-medium text-muted-foreground">
                Selling Price
              </span>
            </div>
            <div className="text-lg font-mono font-bold">
              {formatCurrency(aggregated.totalSellingPrice)}
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold mb-3">
            Detailed Part-wise Cost Breakdown
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-muted">
                  <th className="p-2 text-left text-xs font-semibold border-r border-border">
                    Part Details
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Qty
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Raw Materials
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Process
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Tooling
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Packaging & Logistics
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Procured Parts
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    SGA
                  </th>
                  <th className="p-2 text-right text-xs font-semibold border-r border-border">
                    Profit
                  </th>
                  <th className="p-2 text-right text-xs font-semibold">Total Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {bomItems.length > 0
                  ? bomItems.map((bomItem, index) => {
                      const costItem = costData.find((ci) => ci.itemId === bomItem.id);
                      const breakdown = costItem?.breakdown ?? UNKNOWN_COST_BREAKDOWN;

                      const getItemTypeColor = (type: string) => {
                        switch (type) {
                          case 'assembly':
                            return 'bg-primary/10 text-primary';
                          case 'sub_assembly':
                            return 'bg-primary/10 text-primary';
                          case 'child_part':
                            return 'bg-green-100 text-green-800';
                          default:
                            return 'bg-muted text-foreground';
                        }
                      };

                      return (
                        <tr key={index} className="hover:bg-muted/30">
                          <td className="p-2 text-sm border-r border-border">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <Badge
                                  className={`text-xs ${getItemTypeColor(bomItem.itemType || 'unknown')}`}
                                >
                                  {bomItem.itemType?.replace('_', ' ').toUpperCase() ||
                                    'UNKNOWN'}
                                </Badge>
                                <span className="font-medium">#{index + 1}</span>
                              </div>
                              {bomItem.partNumber && (
                                <div className="text-xs font-mono text-foreground">
                                  PN: {bomItem.partNumber}
                                </div>
                              )}
                              <div className="text-xs font-medium text-foreground">
                                {bomItem.name || `Item ${index + 1}`}
                              </div>
                              {bomItem.description && (
                                <div
                                  className="text-xs text-muted-foreground max-w-xs truncate"
                                  title={bomItem.description}
                                >
                                  {bomItem.description}
                                </div>
                              )}
                              {bomItem.material && (
                                <div className="text-xs text-primary font-mono">
                                  Material: {bomItem.material}
                                </div>
                              )}
                              {bomItem.makeBuy && (
                                <Badge
                                  variant="outline"
                                  className={`text-xs ${bomItem.makeBuy === 'make' ? 'bg-orange-50 text-orange-700' : 'bg-primary/10 text-primary'}`}
                                >
                                  {bomItem.makeBuy.toUpperCase()}
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {bomItem.quantity || 1} {bomItem.unit ? bomItem.unit : 'pcs'}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.rawMaterialCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.processCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.toolingCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.packagingLogisticsCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.procuredPartsCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.sgaCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.profitAmount)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono font-semibold">
                            {formatCurrency(breakdown.totalCost)}
                          </td>
                        </tr>
                      );
                    })
                  : costData.map((item, index) => {
                      const breakdown = item.breakdown;

                      return (
                        <tr key={index} className="hover:bg-muted/30">
                          <td className="p-2 text-sm border-r border-border">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <Badge className="text-xs bg-muted text-foreground">
                                  UNKNOWN
                                </Badge>
                                <span className="font-medium">#{index + 1}</span>
                              </div>
                              <div className="text-xs font-medium text-foreground">
                                Item {index + 1}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                ID: {item.itemId}
                              </div>
                            </div>
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            1 pcs
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.rawMaterialCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.processCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.toolingCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.packagingLogisticsCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.procuredPartsCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.sgaCost)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono border-r border-border">
                            {formatCurrency(breakdown.profitAmount)}
                          </td>
                          <td className="p-2 text-sm text-right font-mono font-semibold">
                            {formatCurrency(breakdown.totalCost)}
                          </td>
                        </tr>
                      );
                    })}
              </tbody>

              <tfoot>
                <tr className="bg-muted font-bold border-t-2 border-foreground">
                  <td
                    className="p-2 text-sm text-right border-r border-border"
                    colSpan={2}
                  >
                    Total ({bomItems.length > 0 ? bomItems.length : costData.length}{' '}
                    parts):
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalRawMaterials)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalProcessCosts)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalToolingCosts)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalPackagingLogistics)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalProcuredParts)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalSgaCost)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono border-r border-border">
                    {formatCurrency(aggregated.totalProfitAmount)}
                  </td>
                  <td className="p-2 text-sm text-right font-mono font-bold">
                    {formatCurrency(aggregated.totalSellingPrice)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold mb-3">
            Hierarchical Cost Summary by Item Type
          </h3>
          <div className="space-y-4">
            {(() => {
              const assemblies = bomItems.filter((item) => item.itemType === 'assembly');
              const subAssemblies = bomItems.filter(
                (item) => item.itemType === 'sub_assembly',
              );
              const childParts = bomItems.filter(
                (item) => item.itemType === 'child_part',
              );

              const calculateTypeTotal = (items: typeof bomItems) => {
                let total = 0;
                for (const item of items) {
                  const cost =
                    costData.find((ci) => ci.itemId === item.id)?.breakdown.totalCost ??
                    null;
                  if (cost === null) return null;
                  total += cost;
                }
                return total;
              };

              const assemblyCost = calculateTypeTotal(assemblies);
              const subAssemblyCost = calculateTypeTotal(subAssemblies);
              const childPartCost = calculateTypeTotal(childParts);
              const grandTotal =
                assemblyCost === null ||
                subAssemblyCost === null ||
                childPartCost === null
                  ? null
                  : assemblyCost + subAssemblyCost + childPartCost;
              const shareOf = (v: number | null) =>
                v === null || grandTotal === null || grandTotal === 0
                  ? null
                  : (v / grandTotal) * 100;

              return (
                <div className="space-y-3">
                  {assemblies.length > 0 && (
                    <div className="border border-primary/30 rounded-lg p-4 bg-primary/5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <Badge className="bg-primary/20 text-primary font-medium">
                            ASSEMBLIES
                          </Badge>
                          <span className="text-sm text-muted-foreground">
                            ({assemblies.length} items)
                          </span>
                        </div>
                        <div className="text-lg font-bold text-primary">
                          {formatCurrency(assemblyCost)}
                        </div>
                      </div>
                      <div className="space-y-2">
                        {assemblies.map((item, index) => {
                          const costItem = costData.find((ci) => ci.itemId === item.id);
                          const itemCost = costItem?.breakdown.totalCost ?? null;
                          return (
                            <div
                              key={index}
                              className="flex items-center justify-between p-2 bg-background/50 rounded border border-border/50"
                            >
                              <div className="flex flex-col">
                                <span className="text-sm font-medium">{item.name}</span>
                                <span className="text-xs text-muted-foreground">
                                  {item.partNumber && `PN: ${item.partNumber} • `}
                                  {item.material && `Material: ${item.material} • `}
                                  Qty: {item.quantity} {item.unit || 'pcs'}
                                </span>
                              </div>
                              <span className="font-mono font-medium">
                                {formatCurrency(itemCost)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {subAssemblies.length > 0 && (
                    <div className="border border-secondary/30 rounded-lg p-4 bg-secondary/5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <Badge className="bg-secondary/20 text-secondary-foreground font-medium">
                            SUB-ASSEMBLIES
                          </Badge>
                          <span className="text-sm text-muted-foreground">
                            ({subAssemblies.length} items)
                          </span>
                        </div>
                        <div className="text-lg font-bold text-secondary-foreground">
                          {formatCurrency(subAssemblyCost)}
                        </div>
                      </div>
                      <div className="space-y-2">
                        {subAssemblies.map((item, index) => {
                          const costItem = costData.find((ci) => ci.itemId === item.id);
                          const itemCost = costItem?.breakdown.totalCost ?? null;
                          return (
                            <div
                              key={index}
                              className="flex items-center justify-between p-2 bg-background/50 rounded border border-border/50"
                            >
                              <div className="flex flex-col">
                                <span className="text-sm font-medium">{item.name}</span>
                                <span className="text-xs text-muted-foreground">
                                  {item.partNumber && `PN: ${item.partNumber} • `}
                                  {item.material && `Material: ${item.material} • `}
                                  Qty: {item.quantity} {item.unit || 'pcs'}
                                </span>
                              </div>
                              <span className="font-mono font-medium">
                                {formatCurrency(itemCost)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {childParts.length > 0 && (
                    <div className="border border-primary/30 rounded-lg p-4 bg-primary/5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <Badge className="bg-primary/20 text-primary font-medium">
                            CHILD PARTS
                          </Badge>
                          <span className="text-sm text-primary/70">
                            ({childParts.length} items)
                          </span>
                        </div>
                        <div className="text-lg font-bold text-primary">
                          {formatCurrency(childPartCost)}
                        </div>
                      </div>
                      <div className="space-y-2">
                        {childParts.map((item, index) => {
                          const costItem = costData.find((ci) => ci.itemId === item.id);
                          const itemCost = costItem?.breakdown.totalCost ?? null;
                          return (
                            <div
                              key={index}
                              className="flex items-center justify-between p-2 bg-primary/10 rounded border border-primary/20"
                            >
                              <div className="flex flex-col">
                                <span className="text-sm font-medium text-primary">
                                  {item.name}
                                </span>
                                <span className="text-xs text-primary/70">
                                  {item.partNumber && `PN: ${item.partNumber} • `}
                                  {item.material && `Material: ${item.material} • `}
                                  Qty: {item.quantity} {item.unit || 'pcs'}
                                </span>
                              </div>
                              <span className="font-mono font-medium text-primary">
                                {formatCurrency(itemCost)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="border-2 border-foreground rounded-lg p-4 bg-muted">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-col">
                        <span className="text-lg font-bold">Total BOM Cost</span>
                        <span className="text-sm text-muted-foreground">
                          {assemblies.length} Assembly + {subAssemblies.length}{' '}
                          Sub-Assembly + {childParts.length} Child Parts ={' '}
                          {bomItems.length} Total Items
                        </span>
                      </div>
                      <div className="text-right">
                        <div className="text-2xl font-bold">
                          {formatCurrency(grandTotal)}
                        </div>
                        <div className="text-sm text-muted-foreground">
                          {grandTotal === null || aggregated.totalCost === null ? (
                            'Total unknown: some items have no cost'
                          ) : grandTotal === aggregated.totalCost ? (
                            <>
                              <Mark kind="ok" /> Matches aggregated total
                            </>
                          ) : (
                            <>
                              <Mark kind="warn" /> Difference:{' '}
                              {formatCurrency(
                                Math.abs(grandTotal - aggregated.totalCost),
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-4 text-center">
                      <div className="p-3 bg-primary/15 border border-primary/30 rounded-lg">
                        <div className="text-sm font-medium text-primary">Assembly</div>
                        <div className="text-lg font-bold text-primary">
                          {formatPercentage(shareOf(assemblyCost))}
                        </div>
                        <div className="text-xs text-primary/90">
                          {formatCurrency(assemblyCost)}
                        </div>
                      </div>
                      <div className="p-3 bg-primary/15 border border-primary/30 rounded-lg">
                        <div className="text-sm font-medium text-primary">
                          Sub-Assembly
                        </div>
                        <div className="text-lg font-bold text-primary">
                          {formatPercentage(shareOf(subAssemblyCost))}
                        </div>
                        <div className="text-xs text-primary/90">
                          {formatCurrency(subAssemblyCost)}
                        </div>
                      </div>
                      <div className="p-3 bg-primary/15 border border-primary/30 rounded-lg">
                        <div className="text-sm font-medium text-primary">
                          Child Parts
                        </div>
                        <div className="text-lg font-bold text-primary">
                          {formatPercentage(shareOf(childPartCost))}
                        </div>
                        <div className="text-xs text-primary/90">
                          {formatCurrency(childPartCost)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 border border-border rounded">
          <div className="text-center">
            <div className="text-xs text-muted-foreground mb-1">Average SGA</div>
            <div className="text-lg font-mono font-semibold">
              {formatPercentage(aggregated.averageSgaPercentage)}
            </div>
          </div>
          <div className="text-center">
            <div className="text-xs text-muted-foreground mb-1">Average Profit</div>
            <div className="text-lg font-mono font-semibold">
              {formatPercentage(aggregated.averageProfitPercentage)}
            </div>
          </div>
          <div className="text-center">
            <div className="text-xs text-muted-foreground mb-1">Total Margin</div>
            <div className="text-lg font-mono font-bold">
              {formatCurrency(aggregated.totalMargin)}
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold mb-3">Top-Level Assemblies</h3>
          <div className="space-y-2">
            <div className="flex items-center justify-between p-3 border border-border rounded hover:bg-muted/30">
              <div className="flex items-center gap-3">
                <Badge variant="outline" className="text-xs">
                  assembly
                </Badge>
                <span className="font-medium text-sm">{bomName}</span>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-xs text-muted-foreground">Cost</div>
                  <div className="font-mono font-semibold">
                    {formatCurrency(aggregated.totalCost)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-muted-foreground">Selling</div>
                  <div className="font-mono font-bold">
                    {formatCurrency(aggregated.totalSellingPrice)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
