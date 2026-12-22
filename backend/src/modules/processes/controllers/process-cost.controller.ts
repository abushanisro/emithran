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
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { RequestAuthGuard } from '../../../common/guards/request-auth.guard';
import { OrganizationContextGuard } from '../../../common/guards/organization-context.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AccessToken } from '../../../common/decorators/access-token.decorator';
import { CurrentOrganization } from '../../../common/decorators/current-organization.decorator';
import { ProcessCostService } from '../services/process-cost.service';
import {
  CreateProcessCostDto,
  UpdateProcessCostDto,
  QueryProcessCostsDto,
  ProcessCostResponseDto,
  ProcessCostListResponseDto,
} from '../dto/process-cost.dto';
import { ProcessCostInput } from '../engines/process-cost-calculation.engine';
import { OrgRole } from '../../../common/authz/authz-policy';

@ApiTags('Process Costs')
@ApiBearerAuth()
@UseGuards(RequestAuthGuard)
@OrgRole('member')
@Controller('process-costs')
export class ProcessCostController {
  private readonly logger = new Logger(ProcessCostController.name);

  constructor(private readonly processCostService: ProcessCostService) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all process cost records' })
  @ApiResponse({
    status: 200,
    description: 'Returns paginated list of process cost records',
    type: ProcessCostListResponseDto,
  })
  async findAll(
    @Query() query: QueryProcessCostsDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<ProcessCostListResponseDto> {
    if (query.bomItemId && Array.isArray(query.bomItemId)) {
      query.bomItemIds = query.bomItemId;
      delete query.bomItemId;
    } else if (query.bomItemId && typeof query.bomItemId === 'string') {
      // If only one bomItemId is provided, keep it in the single field
      // No changes needed
    }

    try {
      this.logger.log(`Fetching process costs for user ${userId}`);
      return await this.processCostService.findAll(query, userId, accessToken);
    } catch (error) {
      this.logger.error(`Failed to fetch process costs: ${error.message}`, error.stack);
      throw error;
    }
  }

  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new process cost' })
  @ApiResponse({
    status: 201,
    description: 'Process cost created successfully',
    type: ProcessCostResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  async create(
    @Body() dto: CreateProcessCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<ProcessCostResponseDto> {
    try {
      this.logger.log(`Creating process cost for user ${userId}`);
      return await this.processCostService.create(
        dto,
        userId,
        accessToken,
        organizationId,
      );
    } catch (error) {
      this.logger.error(`Failed to create process cost: ${error.message}`, error.stack);
      throw error;
    }
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update process cost' })
  @ApiResponse({
    status: 200,
    description: 'Process cost updated successfully',
    type: ProcessCostResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Process cost not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateProcessCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<ProcessCostResponseDto> {
    try {
      this.logger.log(`Updating process cost ${id} for user ${userId}`);
      return await this.processCostService.update(id, dto, userId, accessToken);
    } catch (error) {
      this.logger.error(
        `Failed to update process cost ${id}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete process cost' })
  @ApiResponse({ status: 204, description: 'Process cost deleted successfully' })
  @ApiResponse({ status: 404, description: 'Process cost not found' })
  async delete(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<void> {
    try {
      this.logger.log(`Deleting process cost ${id} for user ${userId}`);
      await this.processCostService.remove(id, userId, accessToken);
    } catch (error) {
      this.logger.error(
        `Failed to delete process cost ${id}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @Post('calculations')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate process cost without saving' })
  @ApiResponse({
    status: 200,
    description: 'Process cost calculated successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  async calculateOnly(@Body() input: ProcessCostInput): Promise<any> {
    try {
      this.logger.log('Calculating process cost without saving');
      return await this.processCostService.calculateOnly(input);
    } catch (error) {
      this.logger.error(
        `Failed to calculate process cost: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }
}
