export interface CalculatorFields {
  shiftsPerDay: number;
  hoursPerShift: number;
  workingDaysPerYear: number;
  plannedMaintenanceHoursPerYear: number;
  capacityUtilizationRate: number;
  landedMachineCost: number;
  accessoriesCostPercentage: number;
  installationCostPercentage: number;
  paybackPeriodYears: number;
  interestRatePercentage: number;
  insuranceRatePercentage: number;
  maintenanceCostPercentage: number;
  machineFootprintSqm: number;
  rentPerSqmPerMonth: number;
  powerKwhPerHour: number;
  electricityCostPerKwh: number;
  adminOverheadPercentage: number;
  profitMarginPercentage: number;
}

export function calculatorFieldsForSave(
  isNew: boolean,
  machineHourRateLocal: number,
): CalculatorFields | Record<string, never> {
  if (!isNew) return {};
  return {
    shiftsPerDay: 1,
    hoursPerShift: 8,
    workingDaysPerYear: 250,
    plannedMaintenanceHoursPerYear: 0,
    capacityUtilizationRate: 85,
    landedMachineCost: machineHourRateLocal > 0 ? machineHourRateLocal : 1,
    accessoriesCostPercentage: 0,
    installationCostPercentage: 10,
    paybackPeriodYears: 10,
    interestRatePercentage: 0,
    insuranceRatePercentage: 0,
    maintenanceCostPercentage: 0,
    machineFootprintSqm: 0,
    rentPerSqmPerMonth: 0,
    powerKwhPerHour: 0,
    electricityCostPerKwh: 0,
    adminOverheadPercentage: 0,
    profitMarginPercentage: 0,
  };
}
