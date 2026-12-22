import { ApiProperty } from '@nestjs/swagger';
import { resolveMachineEconomics } from '../../bom-items/costing/shared/capability/machine-selection/economics-resolver';

export class MHRCalculationResult {
  @ApiProperty()
  workingHoursPerYear: number;

  @ApiProperty()
  availableHoursPerYear: number;

  @ApiProperty()
  effectiveHoursPerYear: number;

  @ApiProperty()
  depreciationPerHour: number;

  @ApiProperty()
  interestPerHour: number;

  @ApiProperty()
  insurancePerHour: number;

  @ApiProperty()
  rentPerHour: number;

  @ApiProperty()
  maintenancePerHour: number;

  @ApiProperty()
  electricityPerHour: number;

  @ApiProperty()
  costOfOwnershipPerHour: number;

  @ApiProperty()
  totalFixedCostPerHour: number;

  @ApiProperty()
  totalVariableCostPerHour: number;

  @ApiProperty()
  totalOperatingCostPerHour: number;

  @ApiProperty()
  adminOverheadPerHour: number;

  @ApiProperty()
  profitMarginPerHour: number;

  @ApiProperty()
  totalMachineHourRate: number;

  @ApiProperty()
  depreciationPerAnnum: number;

  @ApiProperty()
  interestPerAnnum: number;

  @ApiProperty()
  insurancePerAnnum: number;

  @ApiProperty()
  rentPerAnnum: number;

  @ApiProperty()
  maintenancePerAnnum: number;

  @ApiProperty()
  electricityPerAnnum: number;

  @ApiProperty()
  totalFixedCostPerAnnum: number;

  @ApiProperty()
  totalVariableCostPerAnnum: number;

  @ApiProperty()
  totalAnnualCost: number;

  @ApiProperty()
  accessoriesCost: number;

  @ApiProperty()
  installationCost: number;

  @ApiProperty()
  totalCapitalInvestment: number;

  @ApiProperty({ required: false, type: [String] })
  assumedDefaults?: string[];
}

export class MHRResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  userId: string;

  @ApiProperty()
  location: string;

  @ApiProperty()
  commodityCode: string;

  @ApiProperty({ nullable: true })
  machineDescription?: string;

  @ApiProperty({ nullable: true })
  manufacturer?: string;

  @ApiProperty({ nullable: true })
  model?: string;

  @ApiProperty()
  machineName: string;

  @ApiProperty({ nullable: true })
  specification?: string;

  @ApiProperty()
  shiftsPerDay: number;

  @ApiProperty()
  hoursPerShift: number;

  @ApiProperty()
  workingDaysPerYear: number;

  @ApiProperty()
  plannedMaintenanceHoursPerYear: number;

  @ApiProperty()
  capacityUtilizationRate: number;

  @ApiProperty()
  landedMachineCost: number;

  @ApiProperty()
  accessoriesCostPercentage: number;

  @ApiProperty()
  installationCostPercentage: number;

  @ApiProperty()
  paybackPeriodYears: number;

  @ApiProperty()
  interestRatePercentage: number;

  @ApiProperty()
  insuranceRatePercentage: number;

  @ApiProperty()
  machineFootprintSqm: number;

  @ApiProperty()
  rentPerSqmPerMonth: number;

  @ApiProperty()
  maintenanceCostPercentage: number;

  @ApiProperty()
  powerKwhPerHour: number;

  @ApiProperty()
  electricityCostPerKwh: number;

  @ApiProperty()
  adminOverheadPercentage: number;

  @ApiProperty()
  profitMarginPercentage: number;

  @ApiProperty()
  isManualEntry: boolean;

  @ApiProperty({ nullable: true })
  manualMHRValue?: number;

  @ApiProperty({ nullable: true }) processGroup?: string;
  @ApiProperty({ nullable: true }) processRoute?: string;
  @ApiProperty({ nullable: true }) operation?: string;
  @ApiProperty({ nullable: true }) processCategory?: string;
  @ApiProperty({ nullable: true }) machineClass?: string;
  @ApiProperty({ nullable: true }) automationLevel?: string;
  @ApiProperty({ nullable: true }) operators?: number;
  @ApiProperty({ nullable: true }) wageGrade?: string;
  @ApiProperty({ nullable: true }) machinePriceUsd?: number;
  @ApiProperty({ nullable: true }) manufacturerCountry?: string;
  @ApiProperty({ nullable: true }) setupTimeHr?: number;
  @ApiProperty({ nullable: true }) lhrInrPerHr?: number;
  @ApiProperty({ nullable: true }) usdLaborRatePerHr?: number;
  @ApiProperty({ nullable: true }) usdLhrBase?: number;
  @ApiProperty({ nullable: true }) usdLhrBurden?: number;
  @ApiProperty({ nullable: true }) usdLhrTotal?: number;
  @ApiProperty({ nullable: true }) currency?: string;
  @ApiProperty({ nullable: true }) currencySymbol?: string;
  @ApiProperty({ nullable: true }) mhrUsdPerHour?: number;
  @ApiProperty({ nullable: true }) fullyBurdenedLocalPerHr?: number;
  @ApiProperty({ nullable: true }) fullyBurdenedUsdPerHr?: number;
  @ApiProperty({ nullable: true }) lhrUsdEffective?: number;
  @ApiProperty({ nullable: true }) specs?: Record<string, any>;
  @ApiProperty({ nullable: true }) directOverheadRate?: number;
  @ApiProperty({ nullable: true }) indirectOverheadRate?: number;
  @ApiProperty({ nullable: true }) calculatedMhrUsdHr?: number;
  @ApiProperty({ nullable: true }) legacyImportedMhrUsdHr?: number;
  @ApiProperty({ nullable: true }) mhrSource?: string;
  @ApiProperty({ nullable: true }) directOverheadSource?: string;
  @ApiProperty({ nullable: true }) indirectOverheadSource?: string;
  @ApiProperty({ nullable: true }) laborRateSource?: string;
  @ApiProperty({ nullable: true }) economicsVersion?: number;
  @ApiProperty({ nullable: true }) benchmarkDirectOverheadRateUsdHr?: number;
  @ApiProperty({ nullable: true }) benchmarkIndirectOverheadRateUsdHr?: number;
  @ApiProperty({ nullable: true }) benchmarkLaborRateUsdHr?: number;
  @ApiProperty({ nullable: true }) benchmarkSourceKey?: string;
  @ApiProperty({ nullable: true }) maxTonnage?: number;
  @ApiProperty({ nullable: true }) powerKw?: number;
  @ApiProperty({ nullable: true }) maxXMm?: number;
  @ApiProperty({ nullable: true }) maxYMm?: number;
  @ApiProperty({ nullable: true }) maxZMm?: number;
  @ApiProperty({ nullable: true }) maxDiameterMm?: number;
  @ApiProperty({ nullable: true }) maxLengthMm?: number;
  @ApiProperty({ nullable: true }) maxThicknessMm?: number;
  @ApiProperty({ nullable: true }) maxWorkpieceWeightKg?: number;
  @ApiProperty({ nullable: true }) maxThicknessMsMm?: number;
  @ApiProperty({ nullable: true }) maxThicknessSsMm?: number;
  @ApiProperty({ nullable: true }) maxThicknessAlMm?: number;
  @ApiProperty({ nullable: true }) maxThicknessCuMm?: number;
  @ApiProperty({ nullable: true, type: [String] }) cuttableMaterials?: string[];
  @ApiProperty({ nullable: true }) tieBarXMm?: number;
  @ApiProperty({ nullable: true }) tieBarYMm?: number;
  @ApiProperty({ nullable: true }) shotCapacityGrams?: number;
  @ApiProperty({ nullable: true }) minMoldHeightMm?: number;
  @ApiProperty({ nullable: true }) maxMoldHeightMm?: number;
  @ApiProperty({ nullable: true }) pressCycleTimeS?: number;
  @ApiProperty({ nullable: true }) capabilityVersion?: number;
  @ApiProperty({ nullable: true }) capabilitySource?: string;

  @ApiProperty({ nullable: true }) laborTimeStandard?: number;
  @ApiProperty({ nullable: true }) avgUtilization?: number;
  @ApiProperty({ nullable: true }) goodPartYield?: number;
  @ApiProperty({ nullable: true }) machineLengthMm?: number;
  @ApiProperty({ nullable: true }) machineWidthMm?: number;
  @ApiProperty({ nullable: true }) machineLifeYr?: number;
  @ApiProperty({ nullable: true }) machinePowerKw?: number;
  @ApiProperty({ nullable: true }) machineUptimePct?: number;
  @ApiProperty({ nullable: true }) annualMaintenanceFactorPct?: number;
  @ApiProperty({ nullable: true }) footprintAllowanceFactor?: number;
  @ApiProperty({ nullable: true }) installationFactorPct?: number;

  @ApiProperty()
  calculations: MHRCalculationResult;

  @ApiProperty()
  createdAt: string;

  @ApiProperty()
  updatedAt: string;

  static fromDatabase(row: any): MHRResponseDto {
    const resolved = resolveMachineEconomics(row);
    return {
      id: row.id,
      userId: row.user_id,
      location: row.location,
      commodityCode: row.commodity_code,
      machineDescription: row.machine_description,
      manufacturer: row.manufacturer,
      model: row.model,
      machineName: row.machine_name,
      specification: row.specification,
      shiftsPerDay: parseFloat(row.shifts_per_day),
      hoursPerShift: parseFloat(row.hours_per_shift),
      workingDaysPerYear: parseFloat(row.working_days_per_year),
      plannedMaintenanceHoursPerYear: parseFloat(row.planned_maintenance_hours_per_year),
      capacityUtilizationRate: parseFloat(row.capacity_utilization_rate),
      landedMachineCost: parseFloat(row.landed_machine_cost),
      accessoriesCostPercentage: parseFloat(row.accessories_cost_percentage),
      installationCostPercentage: parseFloat(row.installation_cost_percentage),
      paybackPeriodYears: parseFloat(row.payback_period_years),
      interestRatePercentage: parseFloat(row.interest_rate_percentage),
      insuranceRatePercentage: parseFloat(row.insurance_rate_percentage),
      machineFootprintSqm: parseFloat(row.machine_footprint_sqm),
      rentPerSqmPerMonth: parseFloat(row.rent_per_sqm_per_month),
      maintenanceCostPercentage: parseFloat(row.maintenance_cost_percentage),
      powerKwhPerHour: parseFloat(row.power_kwh_per_hour),
      electricityCostPerKwh: parseFloat(row.electricity_cost_per_kwh),
      adminOverheadPercentage: parseFloat(row.admin_overhead_percentage),
      profitMarginPercentage: parseFloat(row.profit_margin_percentage),
      isManualEntry: row.is_manual_entry || false,
      manualMHRValue:
        row.manual_mhr_value != null ? parseFloat(row.manual_mhr_value) : undefined,
      processGroup: row.process_group ?? undefined,
      processRoute: row.process_route ?? undefined,
      operation: row.operation ?? undefined,
      processCategory: row.process_category ?? undefined,
      machineClass: row.machine_class ?? undefined,
      automationLevel: row.automation_level ?? undefined,
      operators: row.operators ?? undefined,
      wageGrade: row.wage_grade ?? undefined,
      machinePriceUsd:
        row.machine_price_usd != null ? parseFloat(row.machine_price_usd) : undefined,
      manufacturerCountry: row.manufacturer_country ?? undefined,
      setupTimeHr: row.setup_time_hr != null ? parseFloat(row.setup_time_hr) : undefined,
      lhrInrPerHr:
        row.lhr_inr_per_hr != null ? parseFloat(row.lhr_inr_per_hr) : undefined,
      usdLaborRatePerHr:
        row.usd_labor_rate_per_hr != null
          ? parseFloat(row.usd_labor_rate_per_hr)
          : undefined,
      usdLhrBase: row.usd_lhr_base != null ? parseFloat(row.usd_lhr_base) : undefined,
      usdLhrBurden:
        row.usd_lhr_burden != null ? parseFloat(row.usd_lhr_burden) : undefined,
      usdLhrTotal: resolved.laborRateUsdHr.value ?? undefined,
      currency: row.currency ?? undefined,
      currencySymbol: row.currency_symbol ?? undefined,
      mhrUsdPerHour:
        row.mhr_usd_per_hour != null ? parseFloat(row.mhr_usd_per_hour) : undefined,
      fullyBurdenedLocalPerHr:
        row.fully_burdened_local_per_hr != null
          ? parseFloat(row.fully_burdened_local_per_hr)
          : undefined,
      fullyBurdenedUsdPerHr:
        row.fully_burdened_usd_per_hr != null
          ? parseFloat(row.fully_burdened_usd_per_hr)
          : undefined,
      lhrUsdEffective:
        row.lhr_usd_effective != null ? parseFloat(row.lhr_usd_effective) : undefined,
      specs: row.specs ?? undefined,
      directOverheadRate: resolved.directOverheadRate.value ?? undefined,
      indirectOverheadRate: resolved.indirectOverheadRate.value ?? undefined,
      directOverheadSource: resolved.directOverheadRate.source,
      indirectOverheadSource: resolved.indirectOverheadRate.source,
      laborRateSource: resolved.laborRateUsdHr.source,
      economicsVersion: row.economics_version ?? undefined,
      benchmarkDirectOverheadRateUsdHr:
        row.benchmark_direct_overhead_rate_usd_hr != null
          ? parseFloat(row.benchmark_direct_overhead_rate_usd_hr)
          : undefined,
      benchmarkIndirectOverheadRateUsdHr:
        row.benchmark_indirect_overhead_rate_usd_hr != null
          ? parseFloat(row.benchmark_indirect_overhead_rate_usd_hr)
          : undefined,
      benchmarkLaborRateUsdHr:
        row.benchmark_labor_rate_usd_hr != null
          ? parseFloat(row.benchmark_labor_rate_usd_hr)
          : undefined,
      benchmarkSourceKey: row.benchmark_source_key ?? undefined,
      calculatedMhrUsdHr:
        row.calculated_mhr_usd_hr != null
          ? parseFloat(row.calculated_mhr_usd_hr)
          : undefined,
      legacyImportedMhrUsdHr:
        row.legacy_imported_mhr_usd_hr != null
          ? parseFloat(row.legacy_imported_mhr_usd_hr)
          : undefined,
      mhrSource: row.mhr_source ?? undefined,
      maxTonnage: row.max_tonnage != null ? parseFloat(row.max_tonnage) : undefined,
      tieBarXMm: row.tie_bar_x_mm != null ? parseFloat(row.tie_bar_x_mm) : undefined,
      tieBarYMm: row.tie_bar_y_mm != null ? parseFloat(row.tie_bar_y_mm) : undefined,
      shotCapacityGrams:
        row.shot_capacity_grams != null ? parseFloat(row.shot_capacity_grams) : undefined,
      minMoldHeightMm:
        row.min_mold_height_mm != null ? parseFloat(row.min_mold_height_mm) : undefined,
      maxMoldHeightMm:
        row.max_mold_height_mm != null ? parseFloat(row.max_mold_height_mm) : undefined,
      pressCycleTimeS:
        row.press_cycle_time_s != null ? parseFloat(row.press_cycle_time_s) : undefined,
      powerKw: row.power_kw != null ? parseFloat(row.power_kw) : undefined,
      maxXMm: row.max_x_mm != null ? parseFloat(row.max_x_mm) : undefined,
      maxYMm: row.max_y_mm != null ? parseFloat(row.max_y_mm) : undefined,
      maxZMm: row.max_z_mm != null ? parseFloat(row.max_z_mm) : undefined,
      maxDiameterMm:
        row.max_diameter_mm != null ? parseFloat(row.max_diameter_mm) : undefined,
      maxLengthMm: row.max_length_mm != null ? parseFloat(row.max_length_mm) : undefined,
      maxThicknessMm:
        row.max_thickness_mm != null ? parseFloat(row.max_thickness_mm) : undefined,
      maxWorkpieceWeightKg:
        row.max_workpiece_weight_kg != null
          ? parseFloat(row.max_workpiece_weight_kg)
          : undefined,
      maxThicknessMsMm:
        row.max_thickness_ms_mm != null ? parseFloat(row.max_thickness_ms_mm) : undefined,
      maxThicknessSsMm:
        row.max_thickness_ss_mm != null ? parseFloat(row.max_thickness_ss_mm) : undefined,
      maxThicknessAlMm:
        row.max_thickness_al_mm != null ? parseFloat(row.max_thickness_al_mm) : undefined,
      maxThicknessCuMm:
        row.max_thickness_cu_mm != null ? parseFloat(row.max_thickness_cu_mm) : undefined,
      cuttableMaterials: row.cuttable_materials ?? undefined,
      capabilityVersion: row.capability_version ?? undefined,
      capabilitySource: row.capability_source ?? undefined,
      laborTimeStandard:
        row.labor_time_standard != null ? parseFloat(row.labor_time_standard) : undefined,
      avgUtilization:
        row.avg_utilization != null ? parseFloat(row.avg_utilization) : undefined,
      goodPartYield:
        row.good_part_yield != null ? parseFloat(row.good_part_yield) : undefined,
      machineLengthMm:
        row.machine_length_mm != null ? parseFloat(row.machine_length_mm) : undefined,
      machineWidthMm:
        row.machine_width_mm != null ? parseFloat(row.machine_width_mm) : undefined,
      machineLifeYr:
        row.machine_life_yr != null ? parseFloat(row.machine_life_yr) : undefined,
      machinePowerKw:
        row.machine_power_kw != null ? parseFloat(row.machine_power_kw) : undefined,
      machineUptimePct:
        row.machine_uptime_pct != null ? parseFloat(row.machine_uptime_pct) : undefined,
      annualMaintenanceFactorPct:
        row.annual_maintenance_factor_pct != null
          ? parseFloat(row.annual_maintenance_factor_pct)
          : undefined,
      footprintAllowanceFactor:
        row.footprint_allowance_factor != null
          ? parseFloat(row.footprint_allowance_factor)
          : undefined,
      installationFactorPct:
        row.installation_factor_pct != null
          ? parseFloat(row.installation_factor_pct)
          : undefined,
      calculations: JSON.parse(row.calculations || '{}'),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export class MHRReferenceDetailDto {
  @ApiProperty()
  found: boolean;

  @ApiProperty({ nullable: true })
  sourceKey: string | null;

  @ApiProperty({ nullable: true, type: Object })
  raw: Record<string, any> | null;
}

export class MHRListResponseDto {
  @ApiProperty({ type: [MHRResponseDto] })
  records: MHRResponseDto[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  limit: number;
}

export class MHRPickerRowDto {
  @ApiProperty() id: string;
  @ApiProperty() machineName: string;
  @ApiProperty() location: string;
  @ApiProperty({ nullable: true }) machineClass?: string;
  @ApiProperty({ nullable: true }) benchmarkSourceKey?: string;
  @ApiProperty({ nullable: true }) processGroup?: string;
  @ApiProperty({ nullable: true }) commodityCode: string | null;
  @ApiProperty() mhrUsdPerHour: number;

  static fromDatabase(
    row: MHRPickerDbRow,
    engineRateUsdPerHour?: number,
  ): MHRPickerRowDto {
    return {
      id: row.id,
      machineName: row.machine_name,
      location: row.location,
      machineClass: row.machine_class ?? undefined,
      benchmarkSourceKey: row.benchmark_source_key ?? undefined,
      processGroup: row.process_group ?? undefined,
      commodityCode: row.commodity_code,
      mhrUsdPerHour: pickerRateUsdPerHour(row) ?? engineRateUsdPerHour ?? 0,
    };
  }
}

export const MHR_PICKER_COLUMNS =
  'id,machine_name,location,machine_class,benchmark_source_key,process_group,commodity_code,' +
  'mhr_usd_per_hour,total_machine_hour_rate,manual_mhr_value,is_manual_entry';

export interface MHRPickerDbRow {
  id: string;
  machine_name: string;
  location: string;
  machine_class: string | null;
  benchmark_source_key: string | null;
  process_group: string | null;
  commodity_code: string | null;
  mhr_usd_per_hour: number | string | null;
  total_machine_hour_rate: number | string | null;
  manual_mhr_value: number | string | null;
  is_manual_entry: boolean | null;
}

export function pickerRateUsdPerHour(
  row: Pick<
    MHRPickerDbRow,
    | 'mhr_usd_per_hour'
    | 'total_machine_hour_rate'
    | 'manual_mhr_value'
    | 'is_manual_entry'
  >,
): number | null {
  if (row.mhr_usd_per_hour != null) return Number(row.mhr_usd_per_hour);
  if (row.is_manual_entry && row.manual_mhr_value) return Number(row.manual_mhr_value);
  const total = Number(row.total_machine_hour_rate ?? 0);
  return total > 0 ? total : null;
}
