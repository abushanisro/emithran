import {
  CHILD_PART_COST_PRECISION,
  CHILD_PART_COST_DEFAULTS,
  CHILD_PART_COST_VALIDATION,
  CHILD_PART_COST_ERROR_MESSAGES,
  MAKE_BUY_OPTIONS,
} from '../constants/child-part-cost-calculation.constants';

export interface ChildPartCostInput {
  partNumber?: string;
  partName?: string;
  description?: string;

  makeBuy: 'make' | 'buy';

  unitCost?: number;
  freight?: number;
  duty?: number;
  overhead?: number;

  rawMaterialCost?: number;
  processCost?: number;

  scrap?: number;
  defectRate?: number;

  quantity?: number;
  moq?: number;
  leadTimeDays?: number;

  currency?: string;

  supplierId?: string;
  supplierName?: string;
  supplierLocation?: string;
  notes?: string;
}

interface ChildPartCostResult {
  partNumber: string;
  partName: string;
  makeBuy: 'make' | 'buy';
  currency: string;

  baseCost: number;

  freightCost: number;
  dutyCost: number;
  overheadCost: number;
  costBeforeQuality: number;

  scrapPercentage: number;
  defectRatePercentage: number;
  scrapAdjustment: number;
  defectAdjustment: number;
  qualityFactor: number;

  totalCostPerPart: number;
  extendedCost: number;

  quantity: number;
  moq: number;
  leadTimeDays: number;
  moqExtendedCost: number;

  freightPercentage: number;
  dutyPercentage: number;
  overheadPercentage: number;
  scrapCostPercentage: number;
  defectCostPercentage: number;

  rawMaterialCost?: number;
  processCost?: number;
  rawMaterialPercentage?: number;
  processCostPercentage?: number;
}

export class ChildPartCostCalculationEngine {
  private readonly precision = CHILD_PART_COST_PRECISION;
  private readonly defaults = CHILD_PART_COST_DEFAULTS;
  private readonly validation = CHILD_PART_COST_VALIDATION;

  calculate(input: ChildPartCostInput): ChildPartCostResult {
    this.validateInput(input);

    const normalized = this.normalizeInput(input);

    const baseCalc = this.calculateBaseCost(normalized);

    const logisticsCalc = this.calculateLogisticsCosts(
      baseCalc.baseCost,
      normalized.makeBuy,
      normalized.freight,
      normalized.duty,
      normalized.overhead,
    );

    const qualityCalc = this.calculateQualityAdjustments(
      logisticsCalc.costBeforeQuality,
      normalized.scrap,
      normalized.defectRate,
    );

    const quantityCalc = this.calculateQuantityEconomics(
      qualityCalc.totalCostPerPart,
      normalized.quantity,
      normalized.moq,
    );

    const percentages = this.calculateCostBreakdownPercentages(
      logisticsCalc,
      qualityCalc,
      baseCalc,
      normalized.makeBuy,
    );

    return this.buildResult(
      normalized,
      baseCalc,
      logisticsCalc,
      qualityCalc,
      quantityCalc,
      percentages,
    );
  }

  private validateInput(input: ChildPartCostInput): void {
    if (
      input.makeBuy !== MAKE_BUY_OPTIONS.BUY &&
      input.makeBuy !== MAKE_BUY_OPTIONS.MAKE
    ) {
      throw new Error(
        `makeBuy must be either '${MAKE_BUY_OPTIONS.BUY}' or '${MAKE_BUY_OPTIONS.MAKE}'`,
      );
    }

    if (input.makeBuy === MAKE_BUY_OPTIONS.BUY) {
      if (input.unitCost === undefined || input.unitCost === null) {
        throw new Error(CHILD_PART_COST_ERROR_MESSAGES.MISSING_COST_INPUT);
      }

      if (
        input.unitCost < this.validation.UNIT_COST.MIN ||
        input.unitCost > this.validation.UNIT_COST.MAX
      ) {
        throw new Error(this.validation.UNIT_COST.DESCRIPTION);
      }
    } else if (input.makeBuy === MAKE_BUY_OPTIONS.MAKE) {
      if (
        (input.rawMaterialCost === undefined || input.rawMaterialCost === null) &&
        (input.processCost === undefined || input.processCost === null)
      ) {
        throw new Error(CHILD_PART_COST_ERROR_MESSAGES.MISSING_COST_INPUT);
      }
    }

    if (input.freight !== undefined) {
      if (
        input.freight < this.validation.FREIGHT.MIN ||
        input.freight > this.validation.FREIGHT.MAX
      ) {
        throw new Error(this.validation.FREIGHT.DESCRIPTION);
      }
    }

    if (input.duty !== undefined) {
      if (
        input.duty < this.validation.DUTY.MIN ||
        input.duty > this.validation.DUTY.MAX
      ) {
        throw new Error(this.validation.DUTY.DESCRIPTION);
      }
    }

    if (input.overhead !== undefined) {
      if (
        input.overhead < this.validation.OVERHEAD.MIN ||
        input.overhead > this.validation.OVERHEAD.MAX
      ) {
        throw new Error(this.validation.OVERHEAD.DESCRIPTION);
      }
    }

    if (input.scrap !== undefined) {
      if (
        input.scrap < this.validation.SCRAP.MIN ||
        input.scrap > this.validation.SCRAP.MAX
      ) {
        throw new Error(this.validation.SCRAP.DESCRIPTION);
      }
    }

    if (input.defectRate !== undefined) {
      if (
        input.defectRate < this.validation.DEFECT_RATE.MIN ||
        input.defectRate > this.validation.DEFECT_RATE.MAX
      ) {
        throw new Error(this.validation.DEFECT_RATE.DESCRIPTION);
      }
    }

    if (input.quantity !== undefined) {
      if (
        input.quantity < this.validation.QUANTITY.MIN ||
        input.quantity > this.validation.QUANTITY.MAX
      ) {
        throw new Error(this.validation.QUANTITY.DESCRIPTION);
      }
    }

    if (input.moq !== undefined) {
      if (input.moq < this.validation.MOQ.MIN || input.moq > this.validation.MOQ.MAX) {
        throw new Error(this.validation.MOQ.DESCRIPTION);
      }
    }

    if (input.leadTimeDays !== undefined) {
      if (
        input.leadTimeDays < this.validation.LEAD_TIME.MIN ||
        input.leadTimeDays > this.validation.LEAD_TIME.MAX
      ) {
        throw new Error(this.validation.LEAD_TIME.DESCRIPTION);
      }
    }
  }

  private normalizeInput(input: ChildPartCostInput) {
    return {
      partNumber: input.partNumber ?? '',
      partName: input.partName ?? '',
      description: input.description ?? '',
      makeBuy: input.makeBuy,
      unitCost: input.unitCost ?? 0,
      freight: input.freight ?? this.defaults.FREIGHT,
      duty: input.duty ?? this.defaults.DUTY,
      overhead: input.overhead ?? this.defaults.OVERHEAD,
      rawMaterialCost: input.rawMaterialCost ?? 0,
      processCost: input.processCost ?? 0,
      scrap: input.scrap ?? this.defaults.SCRAP,
      defectRate: input.defectRate ?? this.defaults.DEFECT_RATE,
      quantity: input.quantity ?? this.defaults.QUANTITY,
      moq: input.moq ?? this.defaults.MOQ,
      leadTimeDays: input.leadTimeDays ?? this.defaults.LEAD_TIME,
      currency: input.currency ?? this.defaults.CURRENCY,
      supplierId: input.supplierId,
      supplierName: input.supplierName,
      supplierLocation: input.supplierLocation,
      notes: input.notes,
    };
  }

  private calculateBaseCost(normalized: ReturnType<typeof this.normalizeInput>) {
    let baseCost = 0;
    let rawMaterialCost: number | undefined;
    let processCost: number | undefined;

    if (normalized.makeBuy === MAKE_BUY_OPTIONS.BUY) {
      baseCost = normalized.unitCost;
    } else {
      rawMaterialCost = normalized.rawMaterialCost;
      processCost = normalized.processCost;
      baseCost = rawMaterialCost + processCost;
    }

    return {
      baseCost: this.round(baseCost, this.precision.COST),
      rawMaterialCost,
      processCost,
    };
  }

  private calculateLogisticsCosts(
    baseCost: number,
    makeBuy: 'make' | 'buy',
    freightPercentage: number,
    dutyPercentage: number,
    overheadPercentage: number,
  ) {
    let freightCost = 0;
    let dutyCost = 0;
    let overheadCost = 0;

    if (makeBuy === MAKE_BUY_OPTIONS.BUY) {
      freightCost = baseCost * (freightPercentage / 100);

      const costWithFreight = baseCost + freightCost;
      dutyCost = costWithFreight * (dutyPercentage / 100);

      const costWithFreightAndDuty = costWithFreight + dutyCost;
      overheadCost = costWithFreightAndDuty * (overheadPercentage / 100);
    }

    const costBeforeQuality = baseCost + freightCost + dutyCost + overheadCost;

    return {
      freightCost: this.round(freightCost, this.precision.COST),
      dutyCost: this.round(dutyCost, this.precision.COST),
      overheadCost: this.round(overheadCost, this.precision.COST),
      costBeforeQuality: this.round(costBeforeQuality, this.precision.COST),
    };
  }

  private calculateQualityAdjustments(
    costBeforeQuality: number,
    scrapPercentage: number,
    defectRatePercentage: number,
  ) {
    const scrapFactor = scrapPercentage > 0 ? 1 / (1 - scrapPercentage / 100) : 1;

    const defectFactor =
      defectRatePercentage > 0 ? 1 / (1 - defectRatePercentage / 100) : 1;

    const qualityFactor = scrapFactor * defectFactor;

    const totalCostPerPart = costBeforeQuality * qualityFactor;

    const scrapAdjustment = costBeforeQuality * (scrapFactor - 1);
    const defectAdjustment = (costBeforeQuality + scrapAdjustment) * (defectFactor - 1);

    return {
      scrapFactor: this.round(scrapFactor, this.precision.PERCENTAGE),
      defectFactor: this.round(defectFactor, this.precision.PERCENTAGE),
      qualityFactor: this.round(qualityFactor, this.precision.PERCENTAGE),
      scrapAdjustment: this.round(scrapAdjustment, this.precision.COST),
      defectAdjustment: this.round(defectAdjustment, this.precision.COST),
      totalCostPerPart: this.round(totalCostPerPart, this.precision.COST),
    };
  }

  private calculateQuantityEconomics(
    totalCostPerPart: number,
    quantity: number,
    moq: number,
  ) {
    const extendedCost = totalCostPerPart * quantity;
    const moqExtendedCost = totalCostPerPart * moq;

    return {
      extendedCost: this.round(extendedCost, this.precision.COST),
      moqExtendedCost: this.round(moqExtendedCost, this.precision.COST),
    };
  }

  private calculateCostBreakdownPercentages(
    logisticsCalc: ReturnType<typeof this.calculateLogisticsCosts>,
    qualityCalc: ReturnType<typeof this.calculateQualityAdjustments>,
    baseCalc: ReturnType<typeof this.calculateBaseCost>,
    makeBuy: 'make' | 'buy',
  ) {
    const total = qualityCalc.totalCostPerPart;

    if (total === 0) {
      return {
        freightPercentage: 0,
        dutyPercentage: 0,
        overheadPercentage: 0,
        scrapCostPercentage: 0,
        defectCostPercentage: 0,
        rawMaterialPercentage: 0,
        processCostPercentage: 0,
      };
    }

    const freightPercentage = (logisticsCalc.freightCost / total) * 100;
    const dutyPercentage = (logisticsCalc.dutyCost / total) * 100;
    const overheadPercentage = (logisticsCalc.overheadCost / total) * 100;
    const scrapCostPercentage = (qualityCalc.scrapAdjustment / total) * 100;
    const defectCostPercentage = (qualityCalc.defectAdjustment / total) * 100;

    let rawMaterialPercentage = 0;
    let processCostPercentage = 0;

    if (
      makeBuy === MAKE_BUY_OPTIONS.MAKE &&
      baseCalc.rawMaterialCost !== undefined &&
      baseCalc.processCost !== undefined
    ) {
      rawMaterialPercentage = (baseCalc.rawMaterialCost / total) * 100;
      processCostPercentage = (baseCalc.processCost / total) * 100;
    }

    return {
      freightPercentage: this.round(freightPercentage, this.precision.PERCENTAGE),
      dutyPercentage: this.round(dutyPercentage, this.precision.PERCENTAGE),
      overheadPercentage: this.round(overheadPercentage, this.precision.PERCENTAGE),
      scrapCostPercentage: this.round(scrapCostPercentage, this.precision.PERCENTAGE),
      defectCostPercentage: this.round(defectCostPercentage, this.precision.PERCENTAGE),
      rawMaterialPercentage: this.round(rawMaterialPercentage, this.precision.PERCENTAGE),
      processCostPercentage: this.round(processCostPercentage, this.precision.PERCENTAGE),
    };
  }

  private buildResult(
    normalized: ReturnType<typeof this.normalizeInput>,
    baseCalc: ReturnType<typeof this.calculateBaseCost>,
    logisticsCalc: ReturnType<typeof this.calculateLogisticsCosts>,
    qualityCalc: ReturnType<typeof this.calculateQualityAdjustments>,
    quantityCalc: ReturnType<typeof this.calculateQuantityEconomics>,
    percentages: ReturnType<typeof this.calculateCostBreakdownPercentages>,
  ): ChildPartCostResult {
    const result: ChildPartCostResult = {
      partNumber: normalized.partNumber,
      partName: normalized.partName,
      makeBuy: normalized.makeBuy,
      currency: normalized.currency,

      baseCost: baseCalc.baseCost,

      freightCost: logisticsCalc.freightCost,
      dutyCost: logisticsCalc.dutyCost,
      overheadCost: logisticsCalc.overheadCost,
      costBeforeQuality: logisticsCalc.costBeforeQuality,

      scrapPercentage: normalized.scrap,
      defectRatePercentage: normalized.defectRate,
      scrapAdjustment: qualityCalc.scrapAdjustment,
      defectAdjustment: qualityCalc.defectAdjustment,
      qualityFactor: qualityCalc.qualityFactor,

      totalCostPerPart: qualityCalc.totalCostPerPart,
      extendedCost: quantityCalc.extendedCost,

      quantity: normalized.quantity,
      moq: normalized.moq,
      leadTimeDays: normalized.leadTimeDays,
      moqExtendedCost: quantityCalc.moqExtendedCost,

      freightPercentage: percentages.freightPercentage,
      dutyPercentage: percentages.dutyPercentage,
      overheadPercentage: percentages.overheadPercentage,
      scrapCostPercentage: percentages.scrapCostPercentage,
      defectCostPercentage: percentages.defectCostPercentage,
    };

    if (normalized.makeBuy === MAKE_BUY_OPTIONS.MAKE) {
      result.rawMaterialCost = baseCalc.rawMaterialCost;
      result.processCost = baseCalc.processCost;
      result.rawMaterialPercentage = percentages.rawMaterialPercentage;
      result.processCostPercentage = percentages.processCostPercentage;
    }

    return result;
  }

  private round(value: number, decimals: number): number {
    const multiplier = Math.pow(10, decimals);
    return Math.round(value * multiplier) / multiplier;
  }
}
