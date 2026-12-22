import { ApiProperty } from '@nestjs/swagger';

enum ProductionShift {
  MORNING = 'MORNING',
  AFTERNOON = 'AFTERNOON',
  NIGHT = 'NIGHT',
}

export class ProductionEntryResponseDto {
  @ApiProperty({ description: 'Entry ID' })
  id: string;

  @ApiProperty({ description: 'Production lot ID' })
  lotId: string;

  @ApiProperty({ description: 'Process ID' })
  processId: string;

  @ApiProperty({ description: 'Process name' })
  processName: string;

  @ApiProperty({ description: 'Entry date' })
  entryDate: string;

  @ApiProperty({ enum: ProductionShift, description: 'Work shift' })
  shift: ProductionShift;

  @ApiProperty({ description: 'Target production quantity' })
  targetQuantity: number;

  @ApiProperty({ description: 'Actual produced quantity' })
  producedQuantity: number;

  @ApiProperty({ description: 'Rejected quantity' })
  rejectedQuantity: number;

  @ApiProperty({ description: 'Rework quantity' })
  reworkQuantity: number;

  @ApiProperty({ description: 'Downtime in minutes' })
  downtimeMinutes: number;

  @ApiProperty({ description: 'Reason for downtime' })
  downtimeReason: string;

  @ApiProperty({ description: 'Quality issues description' })
  qualityIssues: string;

  @ApiProperty({ description: 'Operator notes' })
  operatorNotes: string;

  @ApiProperty({ description: 'User who entered the data' })
  enteredBy: string;

  @ApiProperty({ description: 'Creation timestamp' })
  createdAt: string;

  @ApiProperty({ description: 'Last update timestamp' })
  updatedAt: string;
}

export class WeeklySummaryDto {
  @ApiProperty({ description: 'Week description' })
  week: string;

  @ApiProperty({ description: 'Week start date' })
  weekStart: string;

  @ApiProperty({ description: 'Week end date' })
  weekEnd: string;

  @ApiProperty({ description: 'Total target quantity for the week' })
  targetQuantity: number;

  @ApiProperty({ description: 'Total produced quantity for the week' })
  producedQuantity: number;

  @ApiProperty({ description: 'Total rejected quantity for the week' })
  rejectedQuantity: number;

  @ApiProperty({ description: 'Total rework quantity for the week' })
  reworkQuantity: number;

  @ApiProperty({ description: 'Total downtime in minutes for the week' })
  totalDowntimeMinutes: number;

  @ApiProperty({ description: 'Production efficiency percentage' })
  efficiency: number;
}
