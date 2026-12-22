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
  UseInterceptors,
  UseGuards,
  UploadedFile,
  BadRequestException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ProcessesService } from './processes.service';
import {
  CreateProcessDto,
  UpdateProcessDto,
  QueryProcessesDto,
  CreateReferenceTableDto,
  CreateTableRowDto,
  BulkUpdateTableRowsDto,
} from './dto/processes.dto';
import { ProcessResponseDto, ProcessListResponseDto } from './dto/process-response.dto';
import {
  CreateProcessCalculatorMappingDto,
  UpdateProcessCalculatorMappingDto,
  QueryProcessCalculatorMappingsDto,
  ProcessCalculatorMappingResponseDto,
  ProcessCalculatorMappingListResponseDto,
} from './dto/process-calculator-mapping.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { OrganizationContextGuard } from '../../common/guards/organization-context.guard';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';
import {
  REFERENCE_DOMAINS,
  isReferenceDomain,
  referenceDomainList,
} from './reference-domains';
import { AuditService } from '../../common/audit/audit.service';
import { requireBulkDeleteConfirmation } from '../../common/http/bulk-delete';
import { OrgRole } from '../../common/authz/authz-policy';
import { MAX_XLSX_UPLOAD_BYTES } from '../../common/archive/xlsx-limits';

@ApiTags('Processes')
@ApiBearerAuth()
@OrgRole('member')
@Controller({ path: 'processes', version: '1' })
export class ProcessesController {
  constructor(
    private readonly processesService: ProcessesService,
    private readonly audit: AuditService,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @OrgRole('admin')
  @Post('calculator-mappings/imports')
  @UseGuards(OrganizationContextGuard)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_XLSX_UPLOAD_BYTES, files: 1 } }),
  )
  @ApiOperation({ summary: 'Import process calculator mappings from Excel file' })
  @ApiResponse({ status: 201, description: 'Mappings imported successfully' })
  async importCalculatorMappings(
    @UploadedFile() file: Express.Multer.File,
    @Body('replaceExisting') replaceExisting: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.processesService.importCalculatorMappingsFromExcel(
      file.buffer,
      replaceExisting === 'true',
      user.id,
      token,
      organizationId,
    );
  }

  @OrgRole('viewer')
  @Get('variables')
  @ApiOperation({
    summary:
      'Get domain reference-data variables (sm_reference_data / im_reference_data / machining_reference_data)',
  })
  @ApiResponse({ status: 200, description: 'Domain variables retrieved successfully' })
  async getDomainVariables(
    @Query('domain') domain: string,
    @AccessToken() token: string,
    @Query('search') search?: string,
    @Query('category') category?: string,
  ) {
    if (!isReferenceDomain(domain)) {
      throw new BadRequestException(
        `domain must be one of: ${Object.keys(REFERENCE_DOMAINS).join(', ')}`,
      );
    }
    return this.processesService.getDomainVariables(domain, token, search, category);
  }

  @OrgRole('viewer')
  @Get('reference-domains')
  @ApiOperation({
    summary: 'Every reference-data domain (memory/ folder) the Process page can list',
  })
  getReferenceDomains() {
    return referenceDomainList();
  }

  @OrgRole('viewer')
  @Get('reference-lookup')
  @ApiOperation({
    summary:
      'One staged reference lookup table (columns + rows) of a reference-data domain, or a table served like one (the plastic reference package, a costing table)',
  })
  async getReferenceLookup(
    @Query('domain') domain: string,
    @Query('key') key: string,
    @AccessToken() token: string,
  ) {
    if (!isReferenceDomain(domain)) {
      throw new BadRequestException(
        `domain must be one of: ${Object.keys(REFERENCE_DOMAINS).join(', ')}`,
      );
    }
    if (!key) throw new BadRequestException('key is required');
    return this.processesService.getReferenceLookup(domain, key, token);
  }

  @OrgRole('viewer')
  @Get('calculator-mappings')
  @ApiOperation({ summary: 'Get all process calculator mappings' })
  @ApiResponse({
    status: 200,
    description: 'Process calculator mappings retrieved successfully',
    type: ProcessCalculatorMappingListResponseDto,
  })
  async getProcessCalculatorMappings(
    @Query() query: QueryProcessCalculatorMappingsDto,
    @AccessToken() token: string,
  ): Promise<ProcessCalculatorMappingListResponseDto> {
    return this.processesService.getProcessCalculatorMappings(query, token);
  }

  @OrgRole('admin')
  @Post('calculator-mappings')
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new process calculator mapping' })
  @ApiResponse({
    status: 201,
    description: 'Process calculator mapping created successfully',
    type: ProcessCalculatorMappingResponseDto,
  })
  async createProcessCalculatorMapping(
    @Body() createDto: CreateProcessCalculatorMappingDto,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<ProcessCalculatorMappingResponseDto> {
    return this.processesService.createProcessCalculatorMapping(
      createDto,
      token,
      organizationId,
    );
  }

  @OrgRole('admin')
  @Put('calculator-mappings/:id')
  @ApiOperation({ summary: 'Update process calculator mapping' })
  @ApiResponse({
    status: 200,
    description: 'Process calculator mapping updated successfully',
    type: ProcessCalculatorMappingResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Process calculator mapping not found' })
  async updateProcessCalculatorMapping(
    @Param('id') id: string,
    @Body() updateDto: UpdateProcessCalculatorMappingDto,
    @AccessToken() token: string,
  ): Promise<ProcessCalculatorMappingResponseDto> {
    return this.processesService.updateProcessCalculatorMapping(id, updateDto, token);
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.OK)
  @Delete('calculator-mappings')
  @ApiOperation({
    summary:
      'Clear all process calculator mappings (administrators; needs ?confirm=delete-all)',
  })
  @ApiResponse({ status: 200, description: 'All process calculator mappings deleted' })
  async clearAllCalculatorMappings(
    @AccessToken() token: string,
    @Query('confirm') confirm?: string,
  ) {
    requireBulkDeleteConfirmation(confirm);
    return this.audit.purged('process_calculator_mappings', () =>
      this.processesService.clearAllCalculatorMappings(token),
    );
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete('calculator-mappings/:id')
  @ApiOperation({ summary: 'Delete process calculator mapping' })
  @ApiResponse({
    status: 200,
    description: 'Process calculator mapping deleted successfully',
  })
  async deleteProcessCalculatorMapping(
    @Param('id') id: string,
    @AccessToken() token: string,
  ) {
    return this.processesService.deleteProcessCalculatorMapping(id, token);
  }

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all processes' })
  @ApiResponse({
    status: 200,
    description: 'Processes retrieved successfully',
    type: ProcessListResponseDto,
  })
  async findAll(
    @Query() query: QueryProcessesDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<ProcessListResponseDto> {
    return this.processesService.findAll(query, user.id, token);
  }

  @OrgRole('viewer')
  @Get('sm-lookup-tables')
  @ApiOperation({
    summary:
      'Get live sm_lookup_* cost-engine tables for a process route, shaped as reference tables',
  })
  @ApiResponse({ status: 200, description: 'Live lookup tables retrieved successfully' })
  async getSmLookupTables(
    @Query('group') group: string,
    @Query('route') route: string,
    @AccessToken() token: string,
  ) {
    return this.processesService.getSmLookupTables(group, route, token);
  }

  @OrgRole('viewer')
  @Get('deslag-allowance-table')
  @ApiOperation({
    summary:
      'Perimeter allowance (s/mm) of every Deslag machine in the machine library, shaped as a lookup table',
  })
  @ApiResponse({ status: 200, description: 'Table retrieved successfully' })
  async getDeslagAllowanceTable() {
    return this.processesService.getDeslagAllowanceTable();
  }

  @OrgRole('viewer')
  @Get('turret-machines-table')
  @ApiOperation({
    summary:
      'Punch rate, tool change time and nibble speed of every Turret Press machine, shaped as a lookup table',
  })
  @ApiResponse({ status: 200, description: 'Table retrieved successfully' })
  async getTurretMachinesTable() {
    return this.processesService.getTurretMachinesTable();
  }

  @OrgRole('viewer')
  @Get('source-tables/machine/:id')
  @ApiOperation({
    summary:
      'The machine a calculator input was read from, among the machines of its class and location, shaped as a lookup table',
  })
  async getMachineSourceTable(
    @Param('id') id: string,
    @Query('column') column: string,
    @AccessToken() token: string,
  ) {
    if (!column) throw new BadRequestException('column is required');
    return this.processesService.getMachineSourceTable(id, column, token);
  }

  @OrgRole('viewer')
  @Get('source-tables/material/:id')
  @ApiOperation({
    summary:
      'The material a calculator input was read from, among the materials of its group, shaped as a lookup table',
  })
  async getMaterialSourceTable(
    @Param('id') id: string,
    @Query('column') column: string,
    @AccessToken() token: string,
  ) {
    if (!column) throw new BadRequestException('column is required');
    return this.processesService.getMaterialSourceTable(id, column, token);
  }

  @OrgRole('viewer')
  @Get('waterjet-machines-table')
  @ApiOperation({
    summary:
      'Nozzle delay (pierce time) and jet data of every waterjet machine, shaped as a lookup table',
  })
  @ApiResponse({ status: 200, description: 'Table retrieved successfully' })
  async getWaterjetMachinesTable() {
    return this.processesService.getWaterjetMachinesTable();
  }

  @OrgRole('viewer')
  @Get('press-brake-machines-table')
  @ApiOperation({
    summary:
      'Bend cycle time (time per stroke) and press force of every press brake in the machine library, shaped as a lookup table',
  })
  @ApiResponse({ status: 200, description: 'Table retrieved successfully' })
  async getPressBrakeMachinesTable(@AccessToken() token: string) {
    return this.processesService.getPressBrakeMachinesTable(token);
  }

  @OrgRole('viewer')
  @Get('stroke-rate-factor-table')
  @ApiOperation({
    summary: 'Lookup Table 1: stroke rate factor by machine tonnage and part complexity',
  })
  @ApiResponse({ status: 200, description: 'Table retrieved successfully' })
  async getStrokeRateFactorTable() {
    return this.processesService.getStrokeRateFactorTable();
  }

  @OrgRole('viewer')
  @Get('sm-lookup-tables/by-name/:table')
  @ApiOperation({
    summary:
      'Get one real sm_lookup_* cost-engine table by name (allowlisted tables only) — used by calculator popups\' "view lookup table" button',
  })
  @ApiResponse({ status: 200, description: 'Live lookup table retrieved successfully' })
  @ApiResponse({ status: 400, description: 'Unrecognized table' })
  async getSmLookupTableByName(
    @Param('table') table: string,
    @AccessToken() token: string,
  ) {
    return this.processesService.getSmLookupTableByName(table, token);
  }

  @OrgRole('viewer')
  @Get('machining-lookup-tables/by-name/:table')
  @ApiOperation({
    summary:
      'Get one machining reference table a machining calculator field reads, flattened — for the calculator dialog lookup-table viewer',
  })
  @ApiResponse({
    status: 200,
    description: 'Machining lookup table retrieved successfully',
  })
  @ApiResponse({ status: 400, description: 'Not a machining calculator lookup table' })
  async getMachiningLookupTableByName(
    @Param('table') table: string,
    @Query('outputColumn') outputColumn?: string,
  ) {
    return this.processesService.getMachiningLookupTableByName(table, outputColumn);
  }

  @OrgRole('admin')
  @Put('sm-lookup-table-rows/:table/:id')
  @ApiOperation({
    summary:
      'Update one row of a real sm_lookup_* cost-engine table (allowlisted tables/columns only)',
  })
  @ApiResponse({ status: 200, description: 'Row updated successfully' })
  @ApiResponse({ status: 400, description: 'Unrecognized table or column' })
  @ApiResponse({ status: 404, description: 'Row not found' })
  async updateSmLookupRow(
    @Param('table') table: string,
    @Param('id') id: string,
    @Body() updates: Record<string, unknown>,
    @AccessToken() token: string,
  ) {
    return this.processesService.updateSmLookupRow(table, id, updates, token);
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get process by ID' })
  @ApiResponse({
    status: 200,
    description: 'Process retrieved successfully',
    type: ProcessResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Process not found' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<ProcessResponseDto> {
    return this.processesService.findOne(id, user.id, token);
  }

  @OrgRole('admin')
  @Post()
  @ApiOperation({ summary: 'Create new process' })
  @ApiResponse({
    status: 201,
    description: 'Process created successfully',
    type: ProcessResponseDto,
  })
  async create(
    @Body() createProcessDto: CreateProcessDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<ProcessResponseDto> {
    return this.processesService.create(createProcessDto, user.id, token);
  }

  @OrgRole('admin')
  @Put(':id')
  @ApiOperation({ summary: 'Update process' })
  @ApiResponse({
    status: 200,
    description: 'Process updated successfully',
    type: ProcessResponseDto,
  })
  async update(
    @Param('id') id: string,
    @Body() updateProcessDto: UpdateProcessDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<ProcessResponseDto> {
    return this.processesService.update(id, updateProcessDto, user.id, token);
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete process' })
  @ApiResponse({ status: 200, description: 'Process deleted successfully' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.processesService.remove(id, user.id, token);
  }

  @OrgRole('viewer')
  @Get(':processId/reference-tables')
  @ApiOperation({ summary: 'Get all reference tables for a process' })
  @ApiResponse({ status: 200, description: 'Reference tables retrieved successfully' })
  async getReferenceTables(
    @Param('processId') processId: string,
    @AccessToken() token: string,
  ) {
    return this.processesService.getReferenceTables(processId, token);
  }

  @OrgRole('viewer')
  @Get('reference-tables/:tableId')
  @ApiOperation({ summary: 'Get a specific reference table with rows' })
  @ApiResponse({ status: 200, description: 'Reference table retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Reference table not found' })
  async getReferenceTable(
    @Param('tableId') tableId: string,
    @AccessToken() token: string,
  ) {
    return this.processesService.getReferenceTable(tableId, token);
  }

  @OrgRole('admin')
  @Post(':processId/reference-tables')
  @ApiOperation({ summary: 'Create a new reference table' })
  @ApiResponse({ status: 201, description: 'Reference table created successfully' })
  async createReferenceTable(
    @Param('processId') processId: string,
    @Body() createDto: CreateReferenceTableDto,
    @AccessToken() token: string,
  ) {
    createDto.processId = processId;
    return this.processesService.createReferenceTable(createDto, token);
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete('reference-tables/:tableId')
  @ApiOperation({ summary: 'Delete a reference table' })
  @ApiResponse({ status: 200, description: 'Reference table deleted successfully' })
  async deleteReferenceTable(
    @Param('tableId') tableId: string,
    @AccessToken() token: string,
  ) {
    return this.processesService.deleteReferenceTable(tableId, token);
  }

  @OrgRole('admin')
  @Post('reference-tables/:tableId/rows')
  @ApiOperation({ summary: 'Add a row to a reference table' })
  @ApiResponse({ status: 201, description: 'Table row created successfully' })
  async createTableRow(
    @Param('tableId') tableId: string,
    @Body() createDto: CreateTableRowDto,
    @AccessToken() token: string,
  ) {
    createDto.tableId = tableId;
    return this.processesService.createTableRow(createDto, token);
  }

  @OrgRole('admin')
  @Post('reference-tables/:tableId/row-batches')
  @ApiOperation({ summary: 'Bulk update table rows (delete old, insert new)' })
  @ApiResponse({ status: 200, description: 'Table rows updated successfully' })
  async bulkUpdateTableRows(
    @Param('tableId') tableId: string,
    @Body() bulkDto: BulkUpdateTableRowsDto,
    @AccessToken() token: string,
  ) {
    bulkDto.tableId = tableId;
    return this.processesService.bulkUpdateTableRows(bulkDto, token);
  }
}
