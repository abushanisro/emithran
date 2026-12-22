import { PROCESS_COST_CONSTANTS } from '../constants/process-cost-calculation.constants';
import { eMithranTerms } from './process-cost-terms';

export interface ProcessCostInput {
  opNbr?: number;

  directRate: number;
  indirectRate?: number;
  fringeRate?: number;
  machineRate?: number;
  machineValue?: number;
  currency?: string;

  shiftPatternHoursPerDay?: number;

  setupManning: number;
  setupTime: number;

  batchSize: number;
  heads: number;
  cycleTime: number;
  partsPerCycle: number;

  scrap: number;

  facilityCategory?: string;
  facilityType?: string;
  supplierName?: string;
  supplierLocation?: string;
  facilityId?: string;
  facilityRateId?: string;
  shiftPatternId?: string;
}

interface ProcessCostResult {
  operationNumber: number;
  currency: string;

  directRate: number;
  indirectRate: number;
  fringeRate: number;
  machineRate: number;
  machineValue: number;
  totalLaborRate: number;

  setupTimeHours: number;
  cycleTimePerPartHours: number;
  cycleTimePerPartSeconds: number;

  setupLaborCost: number;
  setupOverheadCost: number;
  setupMachineCost: number;
  totalSetupCost: number;
  setupCostPerPart: number;

  cycleLaborCostPerPart: number;
  cycleOverheadCostPerPart: number;
  cycleMachineCostPerPart: number;
  totalCycleCostPerPart: number;

  totalCostBeforeScrap: number;
  scrapFactor: number;
  scrapAdjustment: number;
  totalCostPerPart: number;

  batchSize: number;
  totalBatchCost: number;

  setupTimePercentage: number;
  cycleTimePercentage: number;
  scrapCostPercentage: number;
  laborCostPercentage: number;
  machineCostPercentage: number;
}

export class ProcessCostCalculationEngine {
  private readonly precision = PROCESS_COST_CONSTANTS.PRECISION;
  private readonly time = PROCESS_COST_CONSTANTS.TIME;

  calculate(input: ProcessCostInput): ProcessCostResult {
    this.validateInput(input);

    const normalized = this.normalizeInput(input);

    const timeCalcs = this.calculateTimeValues(
      normalized.setupTime,
      normalized.cycleTime,
      normalized.partsPerCycle,
    );

    const { setupCosts, cycleCosts, totalCosts } = this.calculateCosts(
      normalized,
      timeCalcs,
    );

    const metrics = this.calculateEfficiencyMetrics(
      setupCosts,
      cycleCosts,
      totalCosts,
      normalized.directRate,
      normalized.indirectRate,
      normalized.fringeRate,
      normalized.machineRate,
    );

    return this.buildResult(
      normalized,
      timeCalcs,
      setupCosts,
      cycleCosts,
      totalCosts,
      metrics,
    );
  }

  private validateInput(input: ProcessCostInput): void {
    const validation = PROCESS_COST_CONSTANTS.VALIDATION;

    if (
      input.directRate < validation.RATES.MIN ||
      input.directRate > validation.RATES.MAX
    ) {
      throw new Error(
        `Direct Rate must be between ${validation.RATES.MIN} and ${validation.RATES.MAX}`,
      );
    }

    if (
      input.setupManning < validation.MANNING.MIN ||
      input.setupManning > validation.MANNING.MAX
    ) {
      throw new Error(
        `Setup Manning must be between ${validation.MANNING.MIN} and ${validation.MANNING.MAX}`,
      );
    }

    if (
      input.setupTime < validation.SETUP_TIME.MIN ||
      input.setupTime > validation.SETUP_TIME.MAX
    ) {
      throw new Error(
        `Setup Time must be between ${validation.SETUP_TIME.MIN} and ${validation.SETUP_TIME.MAX} minutes`,
      );
    }

    if (
      input.batchSize < validation.BATCH_SIZE.MIN ||
      input.batchSize > validation.BATCH_SIZE.MAX
    ) {
      throw new Error(
        `Batch Size must be between ${validation.BATCH_SIZE.MIN} and ${validation.BATCH_SIZE.MAX}`,
      );
    }

    if (input.heads < validation.HEADS.MIN || input.heads > validation.HEADS.MAX) {
      throw new Error(
        `Heads must be between ${validation.HEADS.MIN} and ${validation.HEADS.MAX}`,
      );
    }

    if (
      input.cycleTime <= validation.CYCLE_TIME.EXCLUSIVE_MIN ||
      input.cycleTime > validation.CYCLE_TIME.MAX
    ) {
      throw new Error(
        `Cycle Time must be greater than ${validation.CYCLE_TIME.EXCLUSIVE_MIN} and at most ${validation.CYCLE_TIME.MAX} seconds (received ${input.cycleTime})`,
      );
    }

    if (
      input.partsPerCycle < validation.PARTS_PER_CYCLE.MIN ||
      input.partsPerCycle > validation.PARTS_PER_CYCLE.MAX
    ) {
      throw new Error(
        `Parts Per Cycle must be between ${validation.PARTS_PER_CYCLE.MIN} and ${validation.PARTS_PER_CYCLE.MAX}`,
      );
    }

    if (input.scrap < validation.SCRAP.MIN || input.scrap > validation.SCRAP.MAX) {
      throw new Error(
        `Scrap % must be between ${validation.SCRAP.MIN} and ${validation.SCRAP.MAX}`,
      );
    }
  }

  private normalizeInput(input: ProcessCostInput) {
    return {
      opNbr: input.opNbr ?? 0,
      directRate: input.directRate,
      indirectRate: input.indirectRate ?? 0,
      fringeRate: input.fringeRate ?? 0,
      machineRate: input.machineRate ?? 0,
      machineValue: input.machineValue ?? 0,
      currency: input.currency ?? 'USD',
      setupManning: input.setupManning,
      setupTime: input.setupTime,
      batchSize: input.batchSize,
      heads: input.heads,
      cycleTime: input.cycleTime,
      partsPerCycle: input.partsPerCycle,
      scrap: input.scrap,
    };
  }

  private calculateTimeValues(
    setupTimeMinutes: number,
    cycleTimeSeconds: number,
    partsPerCycle: number,
  ) {
    const setupTimeHours = setupTimeMinutes / this.time.MINUTES_PER_HOUR;

    const cycleTimePerPartHours =
      cycleTimeSeconds / this.time.SECONDS_PER_HOUR / partsPerCycle;
    const cycleTimePerPartSeconds = cycleTimeSeconds / partsPerCycle;

    return {
      setupTimeHours: this.round(setupTimeHours, this.precision.TIME),
      cycleTimePerPartHours: this.round(cycleTimePerPartHours, this.precision.TIME),
      cycleTimePerPartSeconds: this.round(cycleTimePerPartSeconds, this.precision.TIME),
      cycleTimeMinPerPartExact: cycleTimePerPartHours * this.time.MINUTES_PER_HOUR,
    };
  }

  private calculateCosts(
    normalized: ReturnType<typeof this.normalizeInput>,
    timeCalcs: ReturnType<typeof this.calculateTimeValues>,
  ) {
    const MHR = normalized.machineRate;
    const LHR = normalized.directRate + normalized.indirectRate + normalized.fringeRate;

    const setupTimeMinPerPart = normalized.setupTime / Math.max(normalized.batchSize, 1);
    const cycleTimeMinPerPart = timeCalcs.cycleTimeMinPerPartExact;

    const terms = eMithranTerms({
      mhrPerHr: MHR,
      dlrPerHr: LHR,
      qairPerHr: 0,
      setupNDL: normalized.setupManning,
      cycleNDL: normalized.heads,
      cycleTimeMin: cycleTimeMinPerPart,
      setupTimeMin: setupTimeMinPerPart,
      inspTimeMin: 0,
      samplingRate: 0,
      yieldPct: 1 - normalized.scrap / 100,
      netMatCost: 0,
      netWeightKg: 0,
      scrapPricePerKg: 0,
    });

    const mhrMin = MHR / 60;
    const dlrMin = LHR / 60;

    const setupCosts = {
      setupLaborCost: this.round(
        dlrMin * normalized.setupManning * setupTimeMinPerPart,
        this.precision.COST,
      ),
      setupOverheadCost: 0,
      setupMachineCost: this.round(mhrMin * setupTimeMinPerPart, this.precision.COST),
      totalSetupCost: this.round(terms.setupCost, this.precision.COST),
      setupCostPerPart: this.round(terms.setupCost, this.precision.COST),
    };

    const cycleCosts = {
      cycleLaborCostPerPart: this.round(
        dlrMin * normalized.heads * cycleTimeMinPerPart,
        this.precision.COST,
      ),
      cycleOverheadCostPerPart: 0,
      cycleMachineCostPerPart: this.round(
        mhrMin * cycleTimeMinPerPart,
        this.precision.COST,
      ),
      totalCycleCostPerPart: this.round(
        terms.machineCost + terms.laborCost,
        this.precision.COST,
      ),
    };

    const totalCostPerPart = this.round(terms.total, this.precision.COST);
    const scrapAdjustment = this.round(terms.yieldCost, this.precision.COST);
    const totalCosts = {
      totalCostBeforeScrap: this.round(
        terms.total - terms.yieldCost,
        this.precision.COST,
      ),
      scrapFactor: this.round(
        normalized.scrap > 0 ? 1 / (1 - normalized.scrap / 100) : 1,
        this.precision.PERCENTAGE,
      ),
      scrapAdjustment,
      totalCostPerPart,
      totalBatchCost: this.round(
        totalCostPerPart * normalized.batchSize,
        this.precision.COST,
      ),
    };

    return { setupCosts, cycleCosts, totalCosts };
  }

  private calculateEfficiencyMetrics(
    setupCosts: ReturnType<typeof this.calculateCosts>['setupCosts'],
    cycleCosts: ReturnType<typeof this.calculateCosts>['cycleCosts'],
    totalCosts: ReturnType<typeof this.calculateCosts>['totalCosts'],
    directRate: number,
    indirectRate: number,
    fringeRate: number,
    machineRate: number,
  ) {
    const total = totalCosts.totalCostPerPart;

    if (total === 0) {
      return {
        setupTimePercentage: 0,
        cycleTimePercentage: 0,
        scrapCostPercentage: 0,
        laborCostPercentage: 0,
        machineCostPercentage: 0,
      };
    }

    const setupTimePercentage = (setupCosts.setupCostPerPart / total) * 100;
    const cycleTimePercentage = (cycleCosts.totalCycleCostPerPart / total) * 100;
    const scrapCostPercentage = (totalCosts.scrapAdjustment / total) * 100;

    const totalLaborCost = cycleCosts.cycleLaborCostPerPart;
    const totalMachineCost = cycleCosts.cycleMachineCostPerPart;

    const laborCostPercentage = (totalLaborCost / total) * 100;
    const machineCostPercentage = (totalMachineCost / total) * 100;

    return {
      setupTimePercentage: this.round(setupTimePercentage, this.precision.PERCENTAGE),
      cycleTimePercentage: this.round(cycleTimePercentage, this.precision.PERCENTAGE),
      scrapCostPercentage: this.round(scrapCostPercentage, this.precision.PERCENTAGE),
      laborCostPercentage: this.round(laborCostPercentage, this.precision.PERCENTAGE),
      machineCostPercentage: this.round(machineCostPercentage, this.precision.PERCENTAGE),
    };
  }

  private buildResult(
    normalized: ReturnType<typeof this.normalizeInput>,
    timeCalcs: ReturnType<typeof this.calculateTimeValues>,
    setupCosts: ReturnType<typeof this.calculateCosts>['setupCosts'],
    cycleCosts: ReturnType<typeof this.calculateCosts>['cycleCosts'],
    totalCosts: ReturnType<typeof this.calculateCosts>['totalCosts'],
    metrics: ReturnType<typeof this.calculateEfficiencyMetrics>,
  ): ProcessCostResult {
    const totalLaborRate =
      normalized.directRate + normalized.indirectRate + normalized.fringeRate;

    return {
      operationNumber: normalized.opNbr,
      currency: normalized.currency,

      directRate: this.round(normalized.directRate, this.precision.RATE),
      indirectRate: this.round(normalized.indirectRate, this.precision.RATE),
      fringeRate: this.round(normalized.fringeRate, this.precision.RATE),
      machineRate: this.round(normalized.machineRate, this.precision.RATE),
      machineValue: this.round(normalized.machineValue, this.precision.RATE),
      totalLaborRate: this.round(totalLaborRate, this.precision.RATE),

      setupTimeHours: timeCalcs.setupTimeHours,
      cycleTimePerPartHours: timeCalcs.cycleTimePerPartHours,
      cycleTimePerPartSeconds: timeCalcs.cycleTimePerPartSeconds,

      setupLaborCost: setupCosts.setupLaborCost,
      setupOverheadCost: setupCosts.setupOverheadCost,
      setupMachineCost: setupCosts.setupMachineCost,
      totalSetupCost: setupCosts.totalSetupCost,
      setupCostPerPart: setupCosts.setupCostPerPart,

      cycleLaborCostPerPart: cycleCosts.cycleLaborCostPerPart,
      cycleOverheadCostPerPart: cycleCosts.cycleOverheadCostPerPart,
      cycleMachineCostPerPart: cycleCosts.cycleMachineCostPerPart,
      totalCycleCostPerPart: cycleCosts.totalCycleCostPerPart,

      totalCostBeforeScrap: totalCosts.totalCostBeforeScrap,
      scrapFactor: totalCosts.scrapFactor,
      scrapAdjustment: totalCosts.scrapAdjustment,
      totalCostPerPart: totalCosts.totalCostPerPart,

      batchSize: normalized.batchSize,
      totalBatchCost: totalCosts.totalBatchCost,

      setupTimePercentage: metrics.setupTimePercentage,
      cycleTimePercentage: metrics.cycleTimePercentage,
      scrapCostPercentage: metrics.scrapCostPercentage,
      laborCostPercentage: metrics.laborCostPercentage,
      machineCostPercentage: metrics.machineCostPercentage,
    };
  }

  private round(value: number, decimals: number): number {
    const multiplier = Math.pow(10, decimals);
    return Math.round(value * multiplier) / multiplier;
  }
}
