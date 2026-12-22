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
import { ProcuredPartsCostService } from './procured-parts-cost.service';
import {
  CreateProcuredPartsCostDto,
  UpdateProcuredPartsCostDto,
  QueryProcuredPartsCostsDto,
  ProcuredPartsCostResponseDto,
  ProcuredPartsCostListResponseDto,
} from './dto/procured-parts-cost.dto';
import { OrgRole } from '../../common/authz/authz-policy';

@ApiTags('Procured Parts Costs')
@ApiBearerAuth()
@OrgRole('member')
@Controller('procured-parts-costs')
@UseGuards(RequestAuthGuard)
export class ProcuredPartsCostController {
  constructor(private readonly procuredPartsCostService: ProcuredPartsCostService) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all procured parts costs' })
  @ApiResponse({
    status: 200,
    description: 'Returns paginated list of procured parts costs',
    type: ProcuredPartsCostListResponseDto,
  })
  async findAll(
    @Query() query: QueryProcuredPartsCostsDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string,
  ): Promise<ProcuredPartsCostListResponseDto> {
    return this.procuredPartsCostService.findAll(query, userId, accessToken);
  }

  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new procured part cost' })
  @ApiResponse({
    status: 201,
    description: 'Procured part cost created successfully',
    type: ProcuredPartsCostResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  async create(
    @Body() dto: CreateProcuredPartsCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken: string | undefined,
    @CurrentOrganization() organizationId: string,
  ): Promise<ProcuredPartsCostResponseDto> {
    return this.procuredPartsCostService.create(dto, userId, accessToken, organizationId);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update procured part cost' })
  @ApiResponse({
    status: 200,
    description: 'Procured part cost updated successfully',
    type: ProcuredPartsCostResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Procured part cost not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateProcuredPartsCostDto,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken?: string,
  ): Promise<ProcuredPartsCostResponseDto> {
    return this.procuredPartsCostService.update(id, dto, userId, accessToken);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete procured part cost' })
  @ApiResponse({ status: 200, description: 'Procured part cost deleted successfully' })
  @ApiResponse({ status: 404, description: 'Procured part cost not found' })
  async delete(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @AccessToken() accessToken?: string,
  ): Promise<{ message: string }> {
    return this.procuredPartsCostService.delete(id, userId, accessToken);
  }
}
