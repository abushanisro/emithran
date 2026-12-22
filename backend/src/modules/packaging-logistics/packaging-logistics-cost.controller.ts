import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { RequestAuthGuard } from '../../common/guards/request-auth.guard';
import { OrganizationContextGuard } from '../../common/guards/organization-context.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';
import { PackagingLogisticsCostService } from './packaging-logistics-cost.service';
import {
  CreatePackagingLogisticsCostDto,
  UpdatePackagingLogisticsCostDto,
  QueryPackagingLogisticsCostsDto,
  PackagingLogisticsCostResponseDto,
  PackagingLogisticsCostListResponseDto,
} from './dto/packaging-logistics-cost.dto';
import { OrgRole } from '../../common/authz/authz-policy';

@ApiTags('Packaging & Logistics Costs')
@ApiBearerAuth()
@OrgRole('member')
@Controller('packaging-logistics-costs')
@UseGuards(RequestAuthGuard)
export class PackagingLogisticsCostController {
  constructor(
    private readonly packagingLogisticsCostService: PackagingLogisticsCostService,
  ) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all packaging/logistics costs' })
  @ApiResponse({
    status: 200,
    description: 'Returns paginated list of packaging/logistics costs',
    type: PackagingLogisticsCostListResponseDto,
  })
  async findAll(
    @Query() query: QueryPackagingLogisticsCostsDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<PackagingLogisticsCostListResponseDto> {
    return this.packagingLogisticsCostService.findAll(query, userId, accessToken);
  }

  @OrgRole('viewer')
  @Get('freight-rate-benchmarks')
  @ApiOperation({ summary: 'Get real region-pair freight reference rates (USD/kg)' })
  @ApiResponse({ status: 200, description: 'Returns the freight rate benchmark list' })
  async getFreightRateBenchmarks(
    @AccessToken() accessToken?: string,
  ): Promise<Array<{ rateType: string; rateUsdPerKg: number }>> {
    return this.packagingLogisticsCostService.getFreightRateBenchmarks(accessToken);
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get packaging/logistics cost by ID' })
  @ApiResponse({
    status: 200,
    description: 'Returns single packaging/logistics cost',
    type: PackagingLogisticsCostResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Packaging/logistics cost not found' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken?: string,
  ): Promise<PackagingLogisticsCostResponseDto> {
    return this.packagingLogisticsCostService.findOne(id, userId, accessToken);
  }

  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new packaging/logistics cost' })
  @ApiResponse({
    status: 201,
    description: 'Packaging/logistics cost created successfully',
    type: PackagingLogisticsCostResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  async create(
    @Body() dto: CreatePackagingLogisticsCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string | undefined,
    @CurrentOrganization() organizationId: string,
  ): Promise<PackagingLogisticsCostResponseDto> {
    return this.packagingLogisticsCostService.create(
      dto,
      userId,
      accessToken,
      organizationId,
    );
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update packaging/logistics cost' })
  @ApiResponse({
    status: 200,
    description: 'Packaging/logistics cost updated successfully',
    type: PackagingLogisticsCostResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Packaging/logistics cost not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdatePackagingLogisticsCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken?: string,
  ): Promise<PackagingLogisticsCostResponseDto> {
    return this.packagingLogisticsCostService.update(id, dto, userId, accessToken);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete packaging/logistics cost' })
  @ApiResponse({
    status: 200,
    description: 'Packaging/logistics cost deleted successfully',
  })
  @ApiResponse({ status: 404, description: 'Packaging/logistics cost not found' })
  async delete(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken?: string,
  ): Promise<{ message: string }> {
    return this.packagingLogisticsCostService.delete(id, userId, accessToken);
  }
}
