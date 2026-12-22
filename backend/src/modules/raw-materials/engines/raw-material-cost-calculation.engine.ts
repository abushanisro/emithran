import { RAW_MATERIAL_COST_CONSTANTS } from '../constants/raw-material-cost-calculation.constants';

export interface RawMaterialCostInput {
  materialId?: string;
  materialName?: string;
  materialCategory?: string;
  materialType?: string;

  materialCostId?: string;
  costName?: string;
  unitCost: number;
  reclaimRate?: number;
  uom?: string;

  grossUsage: number;
  netUsage: number;
  scrap: number;
  overhead: number;
}

interface RawMaterialCostResult {
  materialName: string;
  costName: string;
  uom: string;

  unitCost: number;
  reclaimRate: number;
  grossUsage: number;
  netUsage: number;
  scrapAmount: number;

  grossMaterialCost: number;
  reclaimValue: number;
  netMaterialCost: number;

  scrapPercentage: number;
  scrapAdjustment: number;
  subtotalBeforeOverhead: number;

  overheadPercentage: number;
  overheadCost: number;

  totalCost: number;
  totalCostPerUnit: number;

  materialUtilizationRate: number;
  scrapRate: number;
  effectiveCostPerUnit: number;
  materialCostPercentage: number;
  reclaimPercentage: number;
  overheadPercentage_ofTotal: number;
}

export class RawMaterialCostCalculationEngine {
  private readonly precision = RAW_MATERIAL_COST_CONSTANTS.PRECISION;

  calculate(input: RawMaterialCostInput): RawMaterialCostResult {
    this.validateInput(input);

    const normalized = this.normalizeInput(input);

    const materialCosts = this.calculateMaterialCosts(
      normalized.grossUsage,
      normalized.netUsage,
      normalized.unitCost,
      normalized.reclaimRate,
    );

    const scrapAdjusted = { scrapAdjustment: 0, subtotal: materialCosts.netMaterialCost };

    const withOverhead = this.applyOverhead(scrapAdjusted.subtotal, normalized.overhead);

    const perUnit = this.calculatePerUnitCosts(
      withOverhead.totalCost,
      normalized.netUsage,
      normalized.grossUsage,
    );

    const metrics = this.calculateEfficiencyMetrics(
      normalized.grossUsage,
      normalized.netUsage,
      materialCosts.grossMaterialCost,
      materialCosts.reclaimValue,
      withOverhead.overheadCost,
      withOverhead.totalCost,
    );

    return this.buildResult(
      normalized,
      materialCosts,
      scrapAdjusted,
      withOverhead,
      perUnit,
      metrics,
    );
  }

  private validateInput(input: RawMaterialCostInput): void {
    const validation = RAW_MATERIAL_COST_CONSTANTS.VALIDATION;

    if (
      input.unitCost < validation.UNIT_COST.MIN ||
      input.unitCost > validation.UNIT_COST.MAX
    ) {
      throw new Error(
        `Unit Cost must be between ₹${validation.UNIT_COST.MIN} and ₹${validation.UNIT_COST.MAX}`,
      );
    }

    if (
      input.grossUsage < validation.USAGE.MIN ||
      input.grossUsage > validation.USAGE.MAX
    ) {
      throw new Error(
        `Gross Usage must be between ${validation.USAGE.MIN} and ${validation.USAGE.MAX}`,
      );
    }

    if (input.scrap < validation.SCRAP.MIN || input.scrap > validation.SCRAP.MAX) {
      throw new Error(
        `Scrap % must be between ${validation.SCRAP.MIN} and ${validation.SCRAP.MAX}`,
      );
    }

    if (
      input.overhead < validation.OVERHEAD.MIN ||
      input.overhead > validation.OVERHEAD.MAX
    ) {
      throw new Error(
        `Overhead % must be between ${validation.OVERHEAD.MIN} and ${validation.OVERHEAD.MAX}`,
      );
    }

    if (
      input.reclaimRate !== undefined &&
      (input.reclaimRate < 0 || input.reclaimRate > input.unitCost)
    ) {
      throw new Error('Reclaim Rate must be between ₹0 and Unit Cost');
    }
  }

  private normalizeInput(input: RawMaterialCostInput) {
    return {
      materialId: input.materialId ?? '',
      materialName: input.materialName ?? '',
      materialCategory: input.materialCategory ?? '',
      materialType: input.materialType ?? '',
      materialCostId: input.materialCostId ?? '',
      costName: input.costName ?? '',
      unitCost: input.unitCost,
      reclaimRate: input.reclaimRate ?? 0,
      uom: input.uom ?? 'KG',
      grossUsage: input.grossUsage,
      netUsage: input.netUsage,
      scrap: input.scrap,
      overhead: input.overhead,
    };
  }

  private calculateMaterialCosts(
    grossUsage: number,
    netUsage: number,
    unitCost: number,
    reclaimRate: number,
  ) {
    const grossMaterialCost = grossUsage * unitCost;

    const scrapAmount = grossUsage - netUsage;

    const reclaimValue = Math.min(scrapAmount * reclaimRate, grossMaterialCost);

    const netMaterialCost = grossMaterialCost - reclaimValue;

    return {
      grossMaterialCost: this.round(grossMaterialCost, this.precision.COST),
      scrapAmount: this.round(scrapAmount, this.precision.USAGE),
      reclaimValue: this.round(reclaimValue, this.precision.COST),
      netMaterialCost: this.round(netMaterialCost, this.precision.COST),
    };
  }

  private applyScrapAdjustment(netMaterialCost: number, scrapPercentage: number) {
    const scrapAdjustment = netMaterialCost * (scrapPercentage / 100);
    const subtotal = netMaterialCost + scrapAdjustment;

    return {
      scrapAdjustment: this.round(scrapAdjustment, this.precision.COST),
      subtotal: this.round(subtotal, this.precision.COST),
    };
  }

  private applyOverhead(subtotal: number, overheadPercentage: number) {
    const overheadCost = subtotal * (overheadPercentage / 100);
    const totalCost = subtotal + overheadCost;

    return {
      overheadCost: this.round(overheadCost, this.precision.COST),
      totalCost: this.round(totalCost, this.precision.COST),
    };
  }

  private calculatePerUnitCosts(totalCost: number, netUsage: number, grossUsage: number) {
    const totalCostPerUnit = grossUsage > 0 ? totalCost / grossUsage : 0;

    const effectiveCostPerUnit = netUsage > 0 ? totalCost / netUsage : 0;

    return {
      totalCostPerUnit: this.round(totalCostPerUnit, this.precision.COST),
      effectiveCostPerUnit: this.round(effectiveCostPerUnit, this.precision.COST),
    };
  }

  private calculateEfficiencyMetrics(
    grossUsage: number,
    netUsage: number,
    grossMaterialCost: number,
    reclaimValue: number,
    overheadCost: number,
    totalCost: number,
  ) {
    const materialUtilizationRate = grossUsage > 0 ? (netUsage / grossUsage) * 100 : 0;

    const scrapRate = grossUsage > 0 ? ((grossUsage - netUsage) / grossUsage) * 100 : 0;

    const materialCostPercentage =
      totalCost > 0 ? (grossMaterialCost / totalCost) * 100 : 0;
    const reclaimPercentage =
      grossMaterialCost > 0 ? (reclaimValue / grossMaterialCost) * 100 : 0;
    const overheadPercentage_ofTotal =
      totalCost > 0 ? (overheadCost / totalCost) * 100 : 0;

    return {
      materialUtilizationRate: this.round(
        materialUtilizationRate,
        this.precision.PERCENTAGE,
      ),
      scrapRate: this.round(scrapRate, this.precision.PERCENTAGE),
      materialCostPercentage: this.round(
        materialCostPercentage,
        this.precision.PERCENTAGE,
      ),
      reclaimPercentage: this.round(reclaimPercentage, this.precision.PERCENTAGE),
      overheadPercentage_ofTotal: this.round(
        overheadPercentage_ofTotal,
        this.precision.PERCENTAGE,
      ),
    };
  }

  private buildResult(
    normalized: ReturnType<typeof this.normalizeInput>,
    materialCosts: ReturnType<typeof this.calculateMaterialCosts>,
    scrapAdjusted: ReturnType<typeof this.applyScrapAdjustment>,
    withOverhead: ReturnType<typeof this.applyOverhead>,
    perUnit: ReturnType<typeof this.calculatePerUnitCosts>,
    metrics: ReturnType<typeof this.calculateEfficiencyMetrics>,
  ): RawMaterialCostResult {
    return {
      materialName: normalized.materialName,
      costName: normalized.costName,
      uom: normalized.uom,

      unitCost: this.round(normalized.unitCost, this.precision.RATE),
      reclaimRate: this.round(normalized.reclaimRate, this.precision.RATE),
      grossUsage: this.round(normalized.grossUsage, this.precision.USAGE),
      netUsage: this.round(normalized.netUsage, this.precision.USAGE),
      scrapAmount: materialCosts.scrapAmount,

      grossMaterialCost: materialCosts.grossMaterialCost,
      reclaimValue: materialCosts.reclaimValue,
      netMaterialCost: materialCosts.netMaterialCost,

      scrapPercentage: this.round(normalized.scrap, this.precision.PERCENTAGE),
      scrapAdjustment: scrapAdjusted.scrapAdjustment,
      subtotalBeforeOverhead: scrapAdjusted.subtotal,

      overheadPercentage: this.round(normalized.overhead, this.precision.PERCENTAGE),
      overheadCost: withOverhead.overheadCost,

      totalCost: withOverhead.totalCost,
      totalCostPerUnit: perUnit.totalCostPerUnit,

      materialUtilizationRate: metrics.materialUtilizationRate,
      scrapRate: metrics.scrapRate,
      effectiveCostPerUnit: perUnit.effectiveCostPerUnit,
      materialCostPercentage: metrics.materialCostPercentage,
      reclaimPercentage: metrics.reclaimPercentage,
      overheadPercentage_ofTotal: metrics.overheadPercentage_ofTotal,
    };
  }

  private round(value: number, decimals: number): number {
    const multiplier = Math.pow(10, decimals);
    return Math.round(value * multiplier) / multiplier;
  }
}
