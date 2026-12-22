import { ApiProperty } from '@nestjs/swagger';

export class SourcedDto {
  @ApiProperty({
    nullable: true,
    description: 'listed (read on a price page), derived or estimate',
  })
  basis: string | null;
  @ApiProperty({ nullable: true }) source: string | null;
  @ApiProperty({ nullable: true, description: 'YYYY-MM-DD' }) asOf: string | null;
}

export class RateBasisMachineDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true }) machineClass: string | null;
  @ApiProperty({ nullable: true }) processGroup: string | null;
  @ApiProperty() location: string;
  @ApiProperty({ nullable: true }) wageGrade: string | null;
  @ApiProperty({ nullable: true }) operators: number | null;
  @ApiProperty({ nullable: true, description: 'The reference list price, USD' })
  referencePriceUsd: number | null;
  @ApiProperty({
    description:
      'Years the machine is written off over (10 where the reference gives none)',
  })
  lifeYears: number;
  @ApiProperty({
    nullable: true,
    description: 'Length x width, m2; null where the reference gives no size',
  })
  footprintM2: number | null;
  @ApiProperty({ nullable: true }) ratedPowerKw: number | null;
}

export class RateBasisRegionDto extends SourcedDto {
  @ApiProperty() region: string;
  @ApiProperty() name: string;
  @ApiProperty() cluster: string;
  @ApiProperty() isDefault: boolean;
  @ApiProperty() currency: string;
  @ApiProperty() electricityPerKwh: number;
  @ApiProperty() electricityBasis: string;
  @ApiProperty() electricitySource: string;
  @ApiProperty() rentPerM2Month: number;
  @ApiProperty() rentBasis: string;
  @ApiProperty() rentSource: string;
}

export class RateBasisParametersDto extends SourcedDto {
  @ApiProperty() capitalRatePct: number;
  @ApiProperty() maintenancePct: number;
  @ApiProperty() insurancePct: number;
  @ApiProperty() installationPct: number;
  @ApiProperty() importLandedPct: number;
  @ApiProperty() salvagePct: number;
  @ApiProperty({
    description:
      "Machine hours a year: the class's own where it has them, else the location's",
  })
  productiveHours: number;
  @ApiProperty() shopOverheadPct: number;
  @ApiProperty() spaceAllowance: number;
  @ApiProperty({
    description:
      "Units of the location's currency in a US dollar when the inputs were researched",
  })
  baseFx: number;
}

export class RateBasisClassDto extends SourcedDto {
  @ApiProperty() machineClass: string;
  @ApiProperty({ description: 'local_make or imported' }) priceBasis: string;
  @ApiProperty({ nullable: true }) priceLow: number | null;
  @ApiProperty({ nullable: true }) priceTypical: number | null;
  @ApiProperty({ nullable: true }) priceHigh: number | null;
  @ApiProperty({ nullable: true }) runningKwLow: number | null;
  @ApiProperty({ nullable: true }) runningKwTypical: number | null;
  @ApiProperty({ nullable: true }) runningKwHigh: number | null;
  @ApiProperty() loadFactor: number;
  @ApiProperty() consumablesPerHour: number;
  @ApiProperty() energyInRate: boolean;
  @ApiProperty({ nullable: true }) footprintM2: number | null;
  @ApiProperty({ nullable: true }) labourGrade: number | null;
  @ApiProperty({
    description:
      'How a machine is placed in the class: rank (its place among the machines by reference price) or price (where its reference price lies between the cheapest, the middle and the dearest machine, on a ratio scale)',
    enum: ['rank', 'price'],
  })
  placement: 'rank' | 'price';
  @ApiProperty({
    description:
      'Machines of the class (same location and process group) the place is taken among',
  })
  machinesInClass: number;
  @ApiProperty({
    nullable: true,
    description:
      "This machine's place among them by reference price: 0 the cheapest, 1 the dearest; null for one machine or no price",
  })
  placeInClass: number | null;
}

export class RateBasisRateDto {
  @ApiProperty() currency: string;
  @ApiProperty() machinePrice: number;
  @ApiProperty() directRate: number;
  @ApiProperty() indirectRate: number;
  @ApiProperty() machineRate: number;
  @ApiProperty({ nullable: true }) labourRate: number | null;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  components: Record<string, number>;
  @ApiProperty({ nullable: true }) computedAt: string | null;
  @ApiProperty({
    nullable: true,
    description:
      'Units of the currency in a US dollar the stored dollar figures were worked out at',
  })
  localPerUsd: number | null;
}

export class RateBasisLabourDto extends SourcedDto {
  @ApiProperty() wageGrade: number;
  @ApiProperty() role: string;
  @ApiProperty() grossPerMonth: number;
  @ApiProperty() burdenPct: number;
  @ApiProperty({ description: 'Hours a year the pay is spread over' })
  hoursPerYear: number;
  @ApiProperty() ratePerHour: number;
}

export class RateBasisMarketDto extends SourcedDto {
  @ApiProperty() rateLow: number;
  @ApiProperty() rateTypical: number;
  @ApiProperty() rateHigh: number;
  @ApiProperty({
    description: "The margin a job shop's price carries over its cost, percent",
  })
  marginPct: number;
}

export class MachineRateBasisDto {
  @ApiProperty() rated: boolean;
  @ApiProperty({ type: RateBasisMachineDto }) machine: RateBasisMachineDto;
  @ApiProperty({ type: RateBasisRegionDto, nullable: true })
  region: RateBasisRegionDto | null;
  @ApiProperty({ type: RateBasisParametersDto, nullable: true })
  parameters: RateBasisParametersDto | null;
  @ApiProperty({ type: RateBasisClassDto, nullable: true })
  classEconomics: RateBasisClassDto | null;
  @ApiProperty({ type: RateBasisRateDto, nullable: true }) rate: RateBasisRateDto | null;
  @ApiProperty({ type: RateBasisLabourDto, nullable: true })
  labour: RateBasisLabourDto | null;
  @ApiProperty({ type: RateBasisMarketDto, nullable: true })
  market: RateBasisMarketDto | null;
}
