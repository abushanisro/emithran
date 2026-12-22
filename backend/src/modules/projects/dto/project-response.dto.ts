import { ApiProperty } from '@nestjs/swagger';
import { ProjectStatus } from './projects.dto';
import { ROLLUP_REPORTING_CURRENCY } from '../../bom-items/costing/shared/core/persisted-currency-contract';

export class ProjectResponseDto {
  @ApiProperty({ example: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Engine Block Manufacturing' })
  name: string;

  @ApiProperty({ example: 'Manufacturing cost analysis project', required: false })
  description?: string;

  @ApiProperty({ example: 'United States', required: false })
  country?: string;

  @ApiProperty({ example: 'California', required: false })
  state?: string;

  @ApiProperty({ example: 'San Francisco', required: false })
  city?: string;

  @ApiProperty({ enum: ProjectStatus, example: ProjectStatus.ACTIVE })
  status: ProjectStatus;

  @ApiProperty({
    example: 3750000,
    required: false,
    description: 'Target price in rupees',
  })
  targetPrice?: number;

  @ApiProperty({ example: 'Automotive', required: false })
  industry?: string;

  @ApiProperty({
    example: 50000,
    required: false,
    description: 'Estimated annual volume',
  })
  estimatedAnnualVolume?: number;

  @ApiProperty({ example: 2500.0, required: false, description: 'Target BOM cost' })
  targetBomCost?: number;

  @ApiProperty({
    example: 'USD',
    required: false,
    description: 'Target BOM cost currency',
  })
  targetBomCostCurrency?: string;

  @ApiProperty({ example: '2025-01-15T10:30:00Z' })
  createdAt: string;

  @ApiProperty({ example: '2025-01-20T14:45:00Z' })
  updatedAt: string;

  @ApiProperty({
    example: 2,
    required: false,
    description: 'Number of BOMs in this project',
  })
  bomCount?: number;

  @ApiProperty({
    example: 14,
    required: false,
    description: 'Total BOM line items across all BOMs',
  })
  bomItemCount?: number;

  @ApiProperty({
    example: 4250.0,
    required: false,
    nullable: true,
    description: 'Actual cost from current BOM snapshots',
  })
  actualCost?: number | null;

  @ApiProperty({ example: 'USD', description: 'Denomination of actualCost' })
  actualCostCurrency: string;

  @ApiProperty({ required: false, description: 'Who created the project' })
  ownerId?: string;

  @ApiProperty({
    example: 'Asha Rao',
    required: false,
    description: "The owner's display name (their email when they have none)",
  })
  ownerName?: string;

  @ApiProperty({
    required: false,
    description:
      'The BOM to open for the project: the one that holds its main assembly, else the one with the most items. Absent when it has none.',
  })
  mainBomId?: string;

  @ApiProperty({
    required: false,
    description:
      "A picture of the project: its main assembly's, else a sub-assembly's, else a part's, as the BOM page stored it (a data URL). Absent until one has been drawn.",
  })
  thumbnailUrl?: string;

  static fromDatabase(row: any): ProjectResponseDto {
    if (!row.id || !row.name || !row.status || !row.created_at || !row.updated_at) {
      throw new Error('Invalid project data from database: missing required fields');
    }

    const dto = new ProjectResponseDto();
    dto.id = row.id;
    dto.name = row.name;
    dto.description = row.description || undefined;
    dto.country = row.country || undefined;
    dto.state = row.state || undefined;
    dto.city = row.city || undefined;
    dto.status = row.status;
    dto.targetPrice = row.target_price ? Number(row.target_price) : undefined;
    dto.industry = row.industry || undefined;
    dto.estimatedAnnualVolume = row.estimated_annual_volume
      ? Number(row.estimated_annual_volume)
      : undefined;
    dto.targetBomCost = row.target_bom_cost ? Number(row.target_bom_cost) : undefined;
    dto.targetBomCostCurrency = row.target_bom_cost_currency || undefined;
    dto.createdAt = row.created_at;
    dto.updatedAt = row.updated_at;
    dto.ownerId = row.user_id || undefined;
    dto.bomCount = row.bom_count ?? 0;
    dto.bomItemCount = row.bom_item_count ?? 0;
    dto.actualCost = row.actual_cost != null ? Number(row.actual_cost) : null;
    dto.actualCostCurrency = ROLLUP_REPORTING_CURRENCY;

    return dto;
  }
}

export class ProjectListResponseDto {
  @ApiProperty({ type: [ProjectResponseDto] })
  projects: ProjectResponseDto[];

  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  limit: number;
}
