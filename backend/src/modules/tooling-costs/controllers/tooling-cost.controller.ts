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
import { ToolingCostService } from '../services/tooling-cost.service';
import {
  CreateToolingCostDto,
  UpdateToolingCostDto,
  QueryToolingCostsDto,
  ToolingCostResponseDto,
  ToolingCostListResponseDto,
} from '../dto/tooling-cost.dto';
import { OrgRole } from '../../../common/authz/authz-policy';

@ApiTags('Tooling Costs')
@ApiBearerAuth()
@OrgRole('member')
@Controller({ path: 'tooling-costs', version: '1' })
@UseGuards(RequestAuthGuard)
export class ToolingCostController {
  constructor(private readonly toolingCostService: ToolingCostService) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all tooling costs' })
  @ApiResponse({
    status: 200,
    description: 'Returns paginated list of tooling costs',
    type: ToolingCostListResponseDto,
  })
  async findAll(
    @Query() query: QueryToolingCostsDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<ToolingCostListResponseDto> {
    return this.toolingCostService.findAll(query, userId, accessToken);
  }

  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new tooling cost' })
  @ApiResponse({
    status: 201,
    description: 'Tooling cost created successfully',
    type: ToolingCostResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  async create(
    @Body() dto: CreateToolingCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<ToolingCostResponseDto> {
    return this.toolingCostService.create(dto, userId, accessToken, organizationId);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update tooling cost' })
  @ApiResponse({
    status: 200,
    description: 'Tooling cost updated successfully',
    type: ToolingCostResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Tooling cost not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateToolingCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<ToolingCostResponseDto> {
    return this.toolingCostService.update(id, dto, userId, accessToken);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete tooling cost' })
  @ApiResponse({ status: 204, description: 'Tooling cost deleted successfully' })
  @ApiResponse({ status: 404, description: 'Tooling cost not found' })
  async delete(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<void> {
    await this.toolingCostService.remove(id, userId, accessToken);
  }
}
