import {
  IsString,
  IsNumber,
  IsOptional,
  IsNotEmpty,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateMHRDto {
  @ApiProperty({ description: 'Location of the machine' })
  @IsString()
  @IsNotEmpty()
  location: string;

  @ApiProperty({ description: 'Commodity code' })
  @IsString()
  @IsNotEmpty()
  commodityCode: string;

  @ApiPropertyOptional({ description: 'Machine description' })
  @IsString()
  @IsOptional()
  machineDescription?: string;

  @ApiPropertyOptional({ description: 'Manufacturer name' })
  @IsString()
  @IsOptional()
  manufacturer?: string;

  @ApiPropertyOptional({ description: 'Model number' })
  @IsString()
  @IsOptional()
  model?: string;

  @ApiProperty({ description: 'Machine name' })
  @IsString()
  @IsNotEmpty()
  machineName: string;

  @ApiPropertyOptional({ description: 'Specification/Selection criteria' })
  @IsString()
  @IsOptional()
  specification?: string;

  @ApiProperty({ description: 'Number of shifts per day', default: 3.0 })
  @IsNumber()
  @Min(0)
  shiftsPerDay: number;

  @ApiProperty({ description: 'Hours per shift', default: 8.0 })
  @IsNumber()
  @Min(0)
  hoursPerShift: number;

  @ApiProperty({ description: 'Working days per year', default: 260.0 })
  @IsNumber()
  @Min(0)
  workingDaysPerYear: number;

  @ApiProperty({ description: 'Planned maintenance hours per year', default: 0.0 })
  @IsNumber()
  @Min(0)
  plannedMaintenanceHoursPerYear: number;

  @ApiProperty({ description: 'Capacity utilization rate (%)', default: 95.0 })
  @IsNumber()
  @Min(0)
  @Max(100)
  capacityUtilizationRate: number;

  @ApiProperty({ description: 'Landed machine cost (INR)' })
  @IsNumber()
  @Min(0)
  landedMachineCost: number;

  @ApiProperty({ description: 'Accessories cost percentage', default: 6.0 })
  @IsNumber()
  @Min(0)
  accessoriesCostPercentage: number;

  @ApiProperty({ description: 'Installation cost percentage', default: 20.0 })
  @IsNumber()
  @Min(0)
  installationCostPercentage: number;

  @ApiProperty({ description: 'Payback period/economic life (years)', default: 10.0 })
  @IsNumber()
  @Min(0)
  paybackPeriodYears: number;

  @ApiProperty({ description: 'Interest rate percentage', default: 8.0 })
  @IsNumber()
  @Min(0)
  interestRatePercentage: number;

  @ApiProperty({ description: 'Insurance rate percentage', default: 1.0 })
  @IsNumber()
  @Min(0)
  insuranceRatePercentage: number;

  @ApiProperty({ description: 'Machine footprint (m²)', default: 0.0 })
  @IsNumber()
  @Min(0)
  machineFootprintSqm: number;

  @ApiProperty({ description: 'Rent per m² per month (INR)', default: 0.0 })
  @IsNumber()
  @Min(0)
  rentPerSqmPerMonth: number;

  @ApiProperty({ description: 'Maintenance cost percentage', default: 6.0 })
  @IsNumber()
  @Min(0)
  maintenanceCostPercentage: number;

  @ApiProperty({ description: 'Power consumption (KWH per hour)', default: 0.0 })
  @IsNumber()
  @Min(0)
  powerKwhPerHour: number;

  @ApiProperty({ description: 'Electricity cost per KWH (INR)', default: 0.0 })
  @IsNumber()
  @Min(0)
  electricityCostPerKwh: number;

  @ApiProperty({ description: 'Admin overhead percentage', default: 0.0 })
  @IsNumber()
  @Min(0)
  adminOverheadPercentage: number;

  @ApiProperty({ description: 'Profit margin percentage', default: 0.0 })
  @IsNumber()
  @Min(0)
  profitMarginPercentage: number;

  @ApiPropertyOptional({
    description: 'Flag indicating if this is a manual entry (skips calculation)',
  })
  @IsOptional()
  isManualEntry?: boolean;

  @ApiPropertyOptional({ description: 'Manually entered MHR value (INR per hour)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  manualMHRValue?: number;

  @ApiPropertyOptional() @IsString() @IsOptional() processGroup?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() processRoute?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() operation?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() processCategory?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() machineClass?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() automationLevel?: string;
  @ApiPropertyOptional({
    description:
      'Operators the machine is manned with; fractional (0.5 = one operator for two machines).',
  })
  @IsNumber()
  @Min(0.01)
  @IsOptional()
  operators?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() wageGrade?: string;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() machinePriceUsd?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() manufacturerCountry?: string;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() setupTimeHr?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() lhrInrPerHr?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLaborRatePerHr?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLhrBase?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLhrBurden?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLhrTotal?: number;
  @ApiPropertyOptional() @IsOptional() specs?: Record<string, any>;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() directOverheadRate?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() indirectOverheadRate?: number;

  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxXMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxYMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxZMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxDiameterMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxLengthMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxTonnage?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxWorkpieceWeightKg?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() powerKw?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessMsMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessSsMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessAlMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessCuMm?: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() cuttableMaterials?: string[];
}

export class UpdateMHRDto {
  @ApiPropertyOptional({ description: 'Location of the machine' })
  @IsString()
  @IsOptional()
  location?: string;

  @ApiPropertyOptional({ description: 'Commodity code' })
  @IsString()
  @IsOptional()
  commodityCode?: string;

  @ApiPropertyOptional({ description: 'Machine description' })
  @IsString()
  @IsOptional()
  machineDescription?: string;

  @ApiPropertyOptional({ description: 'Manufacturer name' })
  @IsString()
  @IsOptional()
  manufacturer?: string;

  @ApiPropertyOptional({ description: 'Model number' })
  @IsString()
  @IsOptional()
  model?: string;

  @ApiPropertyOptional({ description: 'Machine name' })
  @IsString()
  @IsOptional()
  machineName?: string;

  @ApiPropertyOptional({ description: 'Specification/Selection criteria' })
  @IsString()
  @IsOptional()
  specification?: string;

  @ApiPropertyOptional({ description: 'Number of shifts per day' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  shiftsPerDay?: number;

  @ApiPropertyOptional({ description: 'Hours per shift' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  hoursPerShift?: number;

  @ApiPropertyOptional({ description: 'Working days per year' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  workingDaysPerYear?: number;

  @ApiPropertyOptional({ description: 'Planned maintenance hours per year' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  plannedMaintenanceHoursPerYear?: number;

  @ApiPropertyOptional({ description: 'Capacity utilization rate (%)' })
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  capacityUtilizationRate?: number;

  @ApiPropertyOptional({ description: 'Landed machine cost (INR)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  landedMachineCost?: number;

  @ApiPropertyOptional({ description: 'Accessories cost percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  accessoriesCostPercentage?: number;

  @ApiPropertyOptional({ description: 'Installation cost percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  installationCostPercentage?: number;

  @ApiPropertyOptional({ description: 'Payback period/economic life (years)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  paybackPeriodYears?: number;

  @ApiPropertyOptional({ description: 'Interest rate percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  interestRatePercentage?: number;

  @ApiPropertyOptional({ description: 'Insurance rate percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  insuranceRatePercentage?: number;

  @ApiPropertyOptional({ description: 'Machine footprint (m²)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  machineFootprintSqm?: number;

  @ApiPropertyOptional({ description: 'Rent per m² per month (INR)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  rentPerSqmPerMonth?: number;

  @ApiPropertyOptional({ description: 'Maintenance cost percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  maintenanceCostPercentage?: number;

  @ApiPropertyOptional({ description: 'Power consumption (KWH per hour)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  powerKwhPerHour?: number;

  @ApiPropertyOptional({ description: 'Electricity cost per KWH (INR)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  electricityCostPerKwh?: number;

  @ApiPropertyOptional({ description: 'Admin overhead percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  adminOverheadPercentage?: number;

  @ApiPropertyOptional({ description: 'Profit margin percentage' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  profitMarginPercentage?: number;

  @ApiPropertyOptional({
    description: 'Flag indicating if this is a manual entry (skips calculation)',
  })
  @IsOptional()
  isManualEntry?: boolean;

  @ApiPropertyOptional({ description: 'Manually entered MHR value (INR per hour)' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  manualMHRValue?: number;

  @ApiPropertyOptional() @IsString() @IsOptional() processGroup?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() processRoute?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() operation?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() processCategory?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() machineClass?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() automationLevel?: string;
  @ApiPropertyOptional({
    description:
      'Operators the machine is manned with; fractional (0.5 = one operator for two machines).',
  })
  @IsNumber()
  @Min(0.01)
  @IsOptional()
  operators?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() wageGrade?: string;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() machinePriceUsd?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() manufacturerCountry?: string;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() setupTimeHr?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() lhrInrPerHr?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLaborRatePerHr?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLhrBase?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLhrBurden?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() usdLhrTotal?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() directOverheadRate?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() indirectOverheadRate?: number;

  @ApiPropertyOptional() @IsOptional() specs?: Record<string, any>;

  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxXMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxYMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxZMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxDiameterMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxLengthMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxTonnage?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxWorkpieceWeightKg?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() powerKw?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessMsMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessSsMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessAlMm?: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() maxThicknessCuMm?: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() cuttableMaterials?: string[];
}

export class QueryMHRDto {
  @ApiPropertyOptional({ description: 'Search by machine name or description' })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by location' })
  @IsString()
  @IsOptional()
  location?: string;

  @ApiPropertyOptional({ description: 'Filter by commodity code' })
  @IsString()
  @IsOptional()
  commodityCode?: string;

  @ApiPropertyOptional({ description: 'Filter by process group' })
  @IsString()
  @IsOptional()
  processGroup?: string;

  @ApiPropertyOptional({
    description: 'Filter by machine class (e.g. fiber_laser, press_brake)',
  })
  @IsString()
  @IsOptional()
  machineClass?: string;

  @ApiPropertyOptional({ description: 'Filter by wage grade' })
  @IsString()
  @IsOptional()
  wageGrade?: string;

  @ApiPropertyOptional({ description: 'Filter by currency code (e.g. INR, USD, EUR)' })
  @IsString()
  @IsOptional()
  currency?: string;

  @ApiPropertyOptional({ description: 'Page number', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page', default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(10000)
  limit?: number;
}
