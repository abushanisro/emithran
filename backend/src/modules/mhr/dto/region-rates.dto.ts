import { ApiProperty } from '@nestjs/swagger';

export class CostRegionDto {
  @ApiProperty() location: string;
  @ApiProperty() region: string;
  @ApiProperty() name: string;
  @ApiProperty() state: string;
  @ApiProperty() cluster: string;
  @ApiProperty({
    description: 'The region whose rates machine costing uses for the location',
  })
  isDefault: boolean;
  @ApiProperty({ nullable: true }) currency: string | null;
  @ApiProperty({
    nullable: true,
    description: 'All-in price per kWh, in the region currency',
  })
  electricityPerKwh: number | null;
  @ApiProperty({
    nullable: true,
    description: 'Factory rent per square metre a month, in the region currency',
  })
  rentPerM2Month: number | null;
  @ApiProperty({ nullable: true, description: 'The date the inputs are of (YYYY-MM-DD)' })
  asOf: string | null;
}

export class MachineRegionRateDto {
  @ApiProperty() machineId: string;
  @ApiProperty() region: string;
  @ApiProperty() currency: string;
  @ApiProperty() machinePrice: number;
  @ApiProperty() directRate: number;
  @ApiProperty() indirectRate: number;
  @ApiProperty() machineRate: number;
  @ApiProperty({ nullable: true }) labourRate: number | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description:
      'The parts of the direct rate: depreciation, interest, maintenance, insurance, space, energy, consumables',
  })
  components: Record<string, number>;
  @ApiProperty({
    nullable: true,
    description:
      'Units of the region currency in one US dollar, as used for the figures machine costing reads',
  })
  localPerUsd: number | null;
}
