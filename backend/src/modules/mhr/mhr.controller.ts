interface User {
  id: string;
  email: string;
  [key: string]: any;
}
import { Throttle } from '@nestjs/throttler';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Logger,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_XLSX_UPLOAD_BYTES } from '../../common/archive/xlsx-limits';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MHRService } from './mhr.service';
import { CreateMHRDto, UpdateMHRDto, QueryMHRDto } from './dto/mhr.dto';
import {
  MHRResponseDto,
  MHRListResponseDto,
  MHRReferenceDetailDto,
  MHRPickerRowDto,
} from './dto/mhr-response.dto';
import { CostRegionDto, MachineRegionRateDto } from './dto/region-rates.dto';
import { MachineRateBasisDto } from './dto/rate-basis.dto';
import { MhrRegionRatesService } from './mhr-region-rates.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { requireBulkDeleteConfirmation } from '../../common/http/bulk-delete';
import { OrgRole } from '../../common/authz/authz-policy';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';

@ApiTags('MHR')
@ApiBearerAuth()
@OrgRole('member')
@Controller({ path: 'machine-rates', version: '1' })
export class MHRController {
  private readonly logger = new Logger(MHRController.name);

  constructor(
    private readonly mhrService: MHRService,
    private readonly audit: AuditService,
    private readonly regionRates: MhrRegionRatesService,
  ) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all MHR records with pagination and filters' })
  @ApiResponse({
    status: 200,
    description: 'MHR records retrieved successfully',
    type: MHRListResponseDto,
  })
  async findAll(
    @Query() query: QueryMHRDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<MHRListResponseDto> {
    try {
      this.logger.log(
        `Fetching MHR records for user ${user.id}${query.search ? ` with search: ${JSON.stringify(query.search)}` : ''}`,
      );
      return await this.mhrService.findAll(query, user.id, token);
    } catch (error) {
      this.logger.error(`Failed to fetch MHR records: ${error.message}`, error.stack);
      throw error;
    }
  }

  @OrgRole('viewer')
  @Get('picker')
  @ApiOperation({
    summary:
      'Every machine at a location, slim, for the Process/Category/Machine pickers',
  })
  @ApiResponse({ status: 200, type: [MHRPickerRowDto] })
  async findPickerRows(
    @Query('location') location: string | undefined,
    @AccessToken() token: string,
  ): Promise<MHRPickerRowDto[]> {
    return this.mhrService.findPickerRows(location || undefined, token);
  }

  @OrgRole('viewer')
  @Get('categories')
  @ApiOperation({
    summary:
      'Get distinct real machine categories (benchmark_source_key-derived, machine_class fallback), optionally scoped to a real process group',
  })
  async getCategories(
    @Query('processGroup') processGroup: string | undefined,
    @AccessToken() token: string,
  ): Promise<string[]> {
    return this.mhrService.getDistinctCategories(token, processGroup || undefined);
  }

  @OrgRole('viewer')
  @Get('categories-with-class')
  @ApiOperation({
    summary:
      'Get distinct real machine categories paired with their real underlying machine_class, so a form choosing an existing category can reuse its real class instead of saving the display label as a new one',
  })
  async getCategoriesWithClass(
    @Query('processGroup') processGroup: string | undefined,
    @AccessToken() token: string,
  ): Promise<Array<{ category: string; machineClass: string | null }>> {
    return this.mhrService.getDistinctCategoriesWithClass(
      token,
      processGroup || undefined,
    );
  }

  @OrgRole('viewer')
  @Get('process-groups')
  @ApiOperation({
    summary: 'Get distinct real process_group values on file in MHR records',
  })
  async getProcessGroups(@AccessToken() token: string): Promise<string[]> {
    return this.mhrService.getDistinctProcessGroups(token);
  }

  @OrgRole('viewer')
  @Get('locations')
  @ApiOperation({ summary: 'Get distinct locations from MHR records' })
  async getLocations(@AccessToken() token: string): Promise<string[]> {
    return this.mhrService.getDistinctLocations(token);
  }

  @OrgRole('viewer')
  @Get('manufacturer-countries')
  @ApiOperation({ summary: 'Get distinct manufacturer countries from MHR records' })
  async getManufacturerCountries(@AccessToken() token: string): Promise<string[]> {
    return this.mhrService.getDistinctManufacturerCountries(token);
  }

  @OrgRole('viewer')
  @Get('wage-grades')
  @ApiOperation({ summary: 'Get distinct real wage grades from MHR records' })
  async getWageGrades(@AccessToken() token: string): Promise<string[]> {
    return this.mhrService.getDistinctWageGrades(token);
  }

  @OrgRole('viewer')
  @Get('regions')
  @ApiOperation({
    summary:
      'The regions of a location whose machines have their own cost (India: its states and Hosur), with power price and rent',
  })
  @ApiResponse({ status: 200, type: [CostRegionDto] })
  async getRegions(
    @Query('location') location: string | undefined,
    @AccessToken() token: string,
  ): Promise<CostRegionDto[]> {
    if (!location?.trim()) throw new BadRequestException('location is required');
    return this.regionRates.regions(location.trim(), token);
  }

  @OrgRole('viewer')
  @Get('region-rates')
  @ApiOperation({
    summary:
      "Every machine's hour rate, labour rate and price in one region of a location, in the region currency",
  })
  @ApiResponse({ status: 200, type: [MachineRegionRateDto] })
  async getRegionRates(
    @Query('location') location: string | undefined,
    @Query('region') region: string | undefined,
    @AccessToken() token: string,
  ): Promise<MachineRegionRateDto[]> {
    if (!location?.trim() || !region?.trim())
      throw new BadRequestException('location and region are required');
    return this.regionRates.machineRates(location.trim(), region.trim(), token);
  }

  @OrgRole('viewer')
  @Get('benchmark')
  @ApiOperation({ summary: 'Get global MHR benchmark rates (no user data required)' })
  @ApiResponse({
    status: 200,
    description: 'Benchmark MHR rates from mhr_benchmark_rates table',
  })
  async getBenchmarkRates(
    @Query('location') location?: string,
    @Query('processGroup') processGroup?: string,
    @Query('machineClass') machineClass?: string,
  ) {
    return this.mhrService.getBenchmarkRates(location, processGroup, machineClass);
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get MHR record by ID' })
  @ApiResponse({
    status: 200,
    description: 'MHR record retrieved successfully',
    type: MHRResponseDto,
  })
  @ApiResponse({ status: 404, description: 'MHR record not found' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<MHRResponseDto> {
    try {
      this.logger.log(`Fetching MHR record ${id} for user ${user.id}`);
      return await this.mhrService.findOne(id, user.id, token);
    } catch (error) {
      this.logger.error(
        `Failed to fetch MHR record ${id}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @OrgRole('viewer')
  @Get(':id/rate-basis')
  @ApiOperation({
    summary:
      "Everything a machine's hour rate in a region is worked out from, with the source of each input",
  })
  @ApiResponse({ status: 200, type: MachineRateBasisDto })
  async getRateBasis(
    @Param('id') id: string,
    @Query('region') region: string | undefined,
    @AccessToken() token: string,
  ): Promise<MachineRateBasisDto> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      throw new BadRequestException('Invalid MHR record ID format');
    return this.regionRates.rateBasis(id, region?.trim() || undefined, token);
  }

  @OrgRole('viewer')
  @Get(':id/reference-detail')
  @ApiOperation({
    summary: 'Get full machine_library reference detail for an MHR record (read-only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Reference detail lookup result',
    type: MHRReferenceDetailDto,
  })
  async getReferenceDetail(
    @Param('id') id: string,
    @AccessToken() token: string,
  ): Promise<MHRReferenceDetailDto> {
    return this.mhrService.getReferenceDetail(id, token);
  }

  @OrgRole('admin')
  @Post()
  @ApiOperation({ summary: 'Create new MHR record' })
  @ApiResponse({
    status: 201,
    description: 'MHR record created successfully',
    type: MHRResponseDto,
  })
  async create(
    @Body() createMHRDto: CreateMHRDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<MHRResponseDto> {
    try {
      this.logger.log(
        `Creating MHR record ${JSON.stringify(createMHRDto.machineName)} for user ${user.id}`,
      );
      return await this.mhrService.create(createMHRDto, user.id, token, organizationId);
    } catch (error) {
      this.logger.error(`Failed to create MHR record: ${error.message}`, error.stack);
      throw error;
    }
  }

  @OrgRole('admin')
  @Put(':id')
  @ApiOperation({ summary: 'Update MHR record' })
  @ApiResponse({
    status: 200,
    description: 'MHR record updated successfully',
    type: MHRResponseDto,
  })
  async update(
    @Param('id') id: string,
    @Body() updateMHRDto: UpdateMHRDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<MHRResponseDto> {
    try {
      this.logger.log(`Updating MHR record ${id} for user ${user.id}`);
      return await this.mhrService.update(id, updateMHRDto, user.id, token);
    } catch (error) {
      this.logger.error(
        `Failed to update MHR record ${id}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete MHR record' })
  @ApiResponse({ status: 200, description: 'MHR record deleted successfully' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    try {
      this.logger.log(`Deleting MHR record ${id} for user ${user.id}`);
      return await this.mhrService.remove(id, user.id, token);
    } catch (error) {
      this.logger.error(
        `Failed to delete MHR record ${id}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.OK)
  @Delete()
  @ApiOperation({
    summary:
      'Delete all MHR records for the current user (administrators; needs ?confirm=delete-all)',
  })
  @ApiResponse({ status: 200, description: 'All MHR records deleted' })
  async removeAll(
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @Query('confirm') confirm?: string,
  ) {
    requireBulkDeleteConfirmation(confirm);
    this.logger.log(`Deleting all MHR records for user ${user.id}`);
    return this.audit.purged('mhr', () => this.mhrService.removeAll(user.id, token));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @OrgRole('admin')
  @Post('imports')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_XLSX_UPLOAD_BYTES, files: 1 } }),
  )
  @ApiOperation({ summary: 'Import MHR records from Excel (.xlsx)' })
  @ApiResponse({ status: 201, description: 'MHR records imported successfully' })
  async importFromExcel(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    this.logger.log(`Importing MHR records from Excel for user ${user.id}`);
    return this.mhrService.importFromExcel(file.buffer, user.id, token, organizationId);
  }
}
