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
import { RequestAuthGuard } from '../../../common/guards/request-auth.guard';
import { OrganizationContextGuard } from '../../../common/guards/organization-context.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AccessToken } from '../../../common/decorators/access-token.decorator';
import { CurrentOrganization } from '../../../common/decorators/current-organization.decorator';
import { RawMaterialCostService } from '../services/raw-material-cost.service';
import {
  CreateRawMaterialCostDto,
  UpdateRawMaterialCostDto,
  QueryRawMaterialCostsDto,
  RawMaterialCostResponseDto,
  RawMaterialCostListResponseDto,
} from '../dto/raw-material-cost.dto';
import { OrgRole } from '../../../common/authz/authz-policy';

@ApiTags('Raw Material Costs')
@ApiBearerAuth()
@OrgRole('member')
@Controller('raw-material-costs')
@UseGuards(RequestAuthGuard)
export class RawMaterialCostController {
  constructor(private readonly rawMaterialCostService: RawMaterialCostService) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all raw material costs' })
  @ApiResponse({
    status: 200,
    description: 'Returns paginated list of raw material costs',
    type: RawMaterialCostListResponseDto,
  })
  async findAll(
    @Query() query: QueryRawMaterialCostsDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<RawMaterialCostListResponseDto> {
    return this.rawMaterialCostService.findAll(query, userId, accessToken);
  }

  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new raw material cost' })
  @ApiResponse({
    status: 201,
    description: 'Raw material cost created successfully',
    type: RawMaterialCostResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  async create(
    @Body() dto: CreateRawMaterialCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<RawMaterialCostResponseDto> {
    return this.rawMaterialCostService.create(dto, userId, accessToken, organizationId);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update raw material cost' })
  @ApiResponse({
    status: 200,
    description: 'Raw material cost updated successfully',
    type: RawMaterialCostResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Raw material cost not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateRawMaterialCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<RawMaterialCostResponseDto> {
    return this.rawMaterialCostService.update(id, dto, userId, accessToken);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete raw material cost' })
  @ApiResponse({ status: 204, description: 'Raw material cost deleted successfully' })
  @ApiResponse({ status: 404, description: 'Raw material cost not found' })
  async delete(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<void> {
    await this.rawMaterialCostService.remove(id, userId, accessToken);
  }
}
