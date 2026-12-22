import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min } from 'class-validator';

import type { QuoteRates } from '../ex-works-quote';

export class SetQuoteRatesDto implements QuoteRates {
  @ApiProperty({ example: 2, description: 'Percent of the material cost' })
  @IsNumber()
  @Min(0)
  @Max(100)
  materialOverheadPct!: number;

  @ApiProperty({ example: 3, description: 'Percent of the process cost' })
  @IsNumber()
  @Min(0)
  @Max(100)
  processOverheadPct!: number;

  @ApiProperty({ example: 2, description: 'Percent of the part cost' })
  @IsNumber()
  @Min(0)
  @Max(100)
  rejectionPct!: number;

  @ApiProperty({ example: 10, description: 'Percent of the part cost' })
  @IsNumber()
  @Min(0)
  @Max(100)
  sgaPct!: number;

  @ApiProperty({ example: 10, description: 'Percent of the part cost' })
  @IsNumber()
  @Min(0)
  @Max(100)
  profitPct!: number;

  @ApiProperty({ example: 3, description: 'Percent of the part cost' })
  @IsNumber()
  @Min(0)
  @Max(100)
  packingPct!: number;

  @ApiProperty({ example: 'FY2027 rates approved by finance' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
