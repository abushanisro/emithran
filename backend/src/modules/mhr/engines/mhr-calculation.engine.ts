import { MHR_CALCULATION_CONSTANTS } from '../constants/mhr-calculation.constants';
import { CreateMHRDto, UpdateMHRDto } from '../dto/mhr.dto';
import { MHRCalculationResult } from '../dto/mhr-response.dto';

export class MHRCalculationEngine {
  private readonly precision = MHR_CALCULATION_CONSTANTS.PRECISION;
  private readonly defaults = MHR_CALCULATION_CONSTANTS.DEFAULTS;

  calculate(dto: CreateMHRDto | UpdateMHRDto): MHRCalculationResult {
    const hours = this.calculateWorkingHours(dto);

    const capital = this.calculateCapitalInvestment(dto);

    const annualCosts = this.calculateAnnualCosts(
      dto,
      capital,
      hours.effectiveHoursPerYear,
    );

    const hourlyCosts = this.calculateHourlyCosts(
      annualCosts,
      hours.effectiveHoursPerYear,
    );

    const costCategories = this.calculateCostCategories(hourlyCosts);

    const finalMHR = this.calculateFinalMHR(
      dto,
      costCategories.totalOperatingCostPerHour,
    );

    return this.buildCalculationResult(
      hours,
      capital,
      annualCosts,
      hourlyCosts,
      costCategories,
      finalMHR,
    );
  }

  private calculateWorkingHours(dto: CreateMHRDto | UpdateMHRDto) {
    const shiftsPerDay = dto.shiftsPerDay ?? this.defaults.SHIFTS_PER_DAY;
    const hoursPerShift = dto.hoursPerShift ?? this.defaults.HOURS_PER_SHIFT;
    const workingDaysPerYear =
      dto.workingDaysPerYear ?? this.defaults.WORKING_DAYS_PER_YEAR;
    const plannedMaintenanceHours = dto.plannedMaintenanceHoursPerYear ?? 0;
    const capacityUtilization =
      dto.capacityUtilizationRate ?? this.defaults.CAPACITY_UTILIZATION_RATE;

    const workingHoursPerYear = shiftsPerDay * hoursPerShift * workingDaysPerYear;
    const availableHoursPerYear = workingHoursPerYear - plannedMaintenanceHours;
    const effectiveHoursPerYear = availableHoursPerYear * (capacityUtilization / 100);

    return {
      workingHoursPerYear: this.round(workingHoursPerYear, this.precision.HOURS),
      availableHoursPerYear: this.round(availableHoursPerYear, this.precision.HOURS),
      effectiveHoursPerYear: this.round(effectiveHoursPerYear, this.precision.HOURS),
    };
  }

  private calculateCapitalInvestment(dto: CreateMHRDto | UpdateMHRDto) {
    const landedCost = dto.landedMachineCost ?? 0;
    const accessoriesPercentage =
      dto.accessoriesCostPercentage ?? this.defaults.ACCESSORIES_COST_PERCENTAGE;
    const installationPercentage =
      dto.installationCostPercentage ?? this.defaults.INSTALLATION_COST_PERCENTAGE;

    const accessoriesCost = landedCost * (accessoriesPercentage / 100);
    const baseForInstallation = landedCost + accessoriesCost;
    const installationCost = baseForInstallation * (installationPercentage / 100);
    const totalCapitalInvestment = landedCost + accessoriesCost + installationCost;

    return {
      landedCost: this.round(landedCost, this.precision.CURRENCY),
      accessoriesCost: this.round(accessoriesCost, this.precision.CURRENCY),
      installationCost: this.round(installationCost, this.precision.CURRENCY),
      totalCapitalInvestment: this.round(totalCapitalInvestment, this.precision.CURRENCY),
    };
  }

  private calculateAnnualCosts(
    dto: CreateMHRDto | UpdateMHRDto,
    capital: ReturnType<typeof this.calculateCapitalInvestment>,
    effectiveHoursPerYear: number,
  ) {
    const paybackPeriod = dto.paybackPeriodYears ?? this.defaults.PAYBACK_PERIOD_YEARS;
    const interestRate = dto.interestRatePercentage ?? this.defaults.INTEREST_RATE;
    const insuranceRate = dto.insuranceRatePercentage ?? this.defaults.INSURANCE_RATE;
    const maintenanceRate =
      dto.maintenanceCostPercentage ?? this.defaults.MAINTENANCE_COST_PERCENTAGE;

    const depreciationPerAnnum = capital.totalCapitalInvestment / paybackPeriod;
    const interestPerAnnum = depreciationPerAnnum * (interestRate / 100);
    const insurancePerAnnum = capital.totalCapitalInvestment * (insuranceRate / 100);
    const rentPerAnnum =
      (dto.machineFootprintSqm ?? 0) *
      (dto.rentPerSqmPerMonth ?? 0) *
      MHR_CALCULATION_CONSTANTS.TIME.MONTHS_PER_YEAR;
    const maintenancePerAnnum = capital.totalCapitalInvestment * (maintenanceRate / 100);

    const powerPerHour = dto.powerKwhPerHour ?? 0;
    const electricityCostPerKwh = dto.electricityCostPerKwh ?? 0;
    const electricityPerAnnum =
      powerPerHour * electricityCostPerKwh * effectiveHoursPerYear;

    return {
      depreciationPerAnnum: this.round(depreciationPerAnnum, this.precision.CURRENCY),
      interestPerAnnum: this.round(interestPerAnnum, this.precision.CURRENCY),
      insurancePerAnnum: this.round(insurancePerAnnum, this.precision.CURRENCY),
      rentPerAnnum: this.round(rentPerAnnum, this.precision.CURRENCY),
      maintenancePerAnnum: this.round(maintenancePerAnnum, this.precision.CURRENCY),
      electricityPerAnnum: this.round(electricityPerAnnum, this.precision.CURRENCY),
    };
  }

  private calculateHourlyCosts(
    annualCosts: ReturnType<typeof this.calculateAnnualCosts>,
    effectiveHoursPerYear: number,
  ) {
    if (effectiveHoursPerYear === 0) {
      return {
        depreciationPerHour: 0,
        interestPerHour: 0,
        insurancePerHour: 0,
        rentPerHour: 0,
        maintenancePerHour: 0,
        electricityPerHour: 0,
      };
    }

    return {
      depreciationPerHour: this.round(
        annualCosts.depreciationPerAnnum / effectiveHoursPerYear,
        this.precision.RATE,
      ),
      interestPerHour: this.round(
        annualCosts.interestPerAnnum / effectiveHoursPerYear,
        this.precision.RATE,
      ),
      insurancePerHour: this.round(
        annualCosts.insurancePerAnnum / effectiveHoursPerYear,
        this.precision.RATE,
      ),
      rentPerHour: this.round(
        annualCosts.rentPerAnnum / effectiveHoursPerYear,
        this.precision.RATE,
      ),
      maintenancePerHour: this.round(
        annualCosts.maintenancePerAnnum / effectiveHoursPerYear,
        this.precision.RATE,
      ),
      electricityPerHour: this.round(
        annualCosts.electricityPerAnnum / effectiveHoursPerYear,
        this.precision.RATE,
      ),
    };
  }

  private calculateCostCategories(
    hourlyCosts: ReturnType<typeof this.calculateHourlyCosts>,
  ) {
    const costOfOwnershipPerHour =
      hourlyCosts.depreciationPerHour +
      hourlyCosts.interestPerHour +
      hourlyCosts.insurancePerHour +
      hourlyCosts.rentPerHour;

    const totalFixedCostPerHour = costOfOwnershipPerHour + hourlyCosts.maintenancePerHour;

    const totalVariableCostPerHour = hourlyCosts.electricityPerHour;

    const totalOperatingCostPerHour = totalFixedCostPerHour + totalVariableCostPerHour;

    return {
      costOfOwnershipPerHour: this.round(costOfOwnershipPerHour, this.precision.RATE),
      totalFixedCostPerHour: this.round(totalFixedCostPerHour, this.precision.RATE),
      totalVariableCostPerHour: this.round(totalVariableCostPerHour, this.precision.RATE),
      totalOperatingCostPerHour: this.round(
        totalOperatingCostPerHour,
        this.precision.RATE,
      ),
    };
  }

  private calculateFinalMHR(
    dto: CreateMHRDto | UpdateMHRDto,
    totalOperatingCostPerHour: number,
  ) {
    const adminOverheadPercentage = dto.adminOverheadPercentage ?? 0;
    const profitMarginPercentage = dto.profitMarginPercentage ?? 0;

    const adminOverheadPerHour =
      totalOperatingCostPerHour * (adminOverheadPercentage / 100);

    const subtotalBeforeProfit = totalOperatingCostPerHour + adminOverheadPerHour;

    const profitMarginPerHour = subtotalBeforeProfit * (profitMarginPercentage / 100);

    const totalMachineHourRate = subtotalBeforeProfit + profitMarginPerHour;

    return {
      adminOverheadPerHour: this.round(adminOverheadPerHour, this.precision.RATE),
      profitMarginPerHour: this.round(profitMarginPerHour, this.precision.RATE),
      totalMachineHourRate: this.round(totalMachineHourRate, this.precision.RATE),
    };
  }

  private buildCalculationResult(
    hours: ReturnType<typeof this.calculateWorkingHours>,
    capital: ReturnType<typeof this.calculateCapitalInvestment>,
    annualCosts: ReturnType<typeof this.calculateAnnualCosts>,
    hourlyCosts: ReturnType<typeof this.calculateHourlyCosts>,
    costCategories: ReturnType<typeof this.calculateCostCategories>,
    finalMHR: ReturnType<typeof this.calculateFinalMHR>,
  ): MHRCalculationResult {
    const totalFixedCostPerAnnum =
      annualCosts.depreciationPerAnnum +
      annualCosts.interestPerAnnum +
      annualCosts.insurancePerAnnum +
      annualCosts.rentPerAnnum +
      annualCosts.maintenancePerAnnum;

    const totalVariableCostPerAnnum = annualCosts.electricityPerAnnum;
    const totalAnnualCost = totalFixedCostPerAnnum + totalVariableCostPerAnnum;

    return {
      workingHoursPerYear: hours.workingHoursPerYear,
      availableHoursPerYear: hours.availableHoursPerYear,
      effectiveHoursPerYear: hours.effectiveHoursPerYear,

      depreciationPerHour: hourlyCosts.depreciationPerHour,
      interestPerHour: hourlyCosts.interestPerHour,
      insurancePerHour: hourlyCosts.insurancePerHour,
      rentPerHour: hourlyCosts.rentPerHour,
      maintenancePerHour: hourlyCosts.maintenancePerHour,
      electricityPerHour: hourlyCosts.electricityPerHour,

      costOfOwnershipPerHour: costCategories.costOfOwnershipPerHour,
      totalFixedCostPerHour: costCategories.totalFixedCostPerHour,
      totalVariableCostPerHour: costCategories.totalVariableCostPerHour,
      totalOperatingCostPerHour: costCategories.totalOperatingCostPerHour,

      adminOverheadPerHour: finalMHR.adminOverheadPerHour,
      profitMarginPerHour: finalMHR.profitMarginPerHour,
      totalMachineHourRate: finalMHR.totalMachineHourRate,

      depreciationPerAnnum: annualCosts.depreciationPerAnnum,
      interestPerAnnum: annualCosts.interestPerAnnum,
      insurancePerAnnum: annualCosts.insurancePerAnnum,
      rentPerAnnum: annualCosts.rentPerAnnum,
      maintenancePerAnnum: annualCosts.maintenancePerAnnum,
      electricityPerAnnum: annualCosts.electricityPerAnnum,
      totalFixedCostPerAnnum: this.round(totalFixedCostPerAnnum, this.precision.CURRENCY),
      totalVariableCostPerAnnum: this.round(
        totalVariableCostPerAnnum,
        this.precision.CURRENCY,
      ),
      totalAnnualCost: this.round(totalAnnualCost, this.precision.CURRENCY),

      accessoriesCost: capital.accessoriesCost,
      installationCost: capital.installationCost,
      totalCapitalInvestment: capital.totalCapitalInvestment,
    };
  }

  private round(value: number, decimals: number): number {
    const multiplier = Math.pow(10, decimals);
    return Math.round(value * multiplier) / multiplier;
  }
}
