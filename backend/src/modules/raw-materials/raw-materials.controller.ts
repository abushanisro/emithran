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
  HttpCode,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  BadRequestException,
  HttpException,
  Logger,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
} from '@nestjs/swagger';
import { RawMaterialsService } from './raw-materials.service';
import { MaterialStockPricesService } from './services/material-stock-prices.service';
import { SaveRawMaterialEditorDto } from './dto/raw-material-editor.dto';
import { RawMaterialEditorService } from './services/raw-material-editor.service';
import { CreateRawMaterialDto, QueryRawMaterialsDto } from './dto/raw-materials.dto';
import { MATERIAL_CLASSES, MaterialShape } from './constants/raw-material.constants';
import {
  RawMaterialResponseDto,
  RawMaterialListResponseDto,
} from './dto/raw-material-response.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { OrganizationContextGuard } from '../../common/guards/organization-context.guard';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';
import * as ExcelJS from 'exceljs';
import { AuditService } from '../../common/audit/audit.service';
import { requireBulkDeleteConfirmation } from '../../common/http/bulk-delete';
import { OrgRole } from '../../common/authz/authz-policy';
import { MAX_XLSX_UPLOAD_BYTES } from '../../common/archive/xlsx-limits';
import { readWorkbook } from '../../common/heavy-work/heavy-work';

@ApiTags('Raw Materials')
@ApiBearerAuth()
@OrgRole('member')
@Controller({ path: 'raw-materials', version: '1' })
export class RawMaterialsController {
  private readonly logger = new Logger(RawMaterialsController.name);

  constructor(
    private readonly rawMaterialsService: RawMaterialsService,
    private readonly stockPricesService: MaterialStockPricesService,
    private readonly editorService: RawMaterialEditorService,
    private readonly audit: AuditService,
  ) {}

  @OrgRole('viewer')
  @Get('enhanced')
  @ApiOperation({ summary: 'Get enhanced raw materials with comprehensive properties' })
  @ApiResponse({ status: 200, description: 'Enhanced materials retrieved successfully' })
  async getEnhancedMaterials(
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('materialClass') materialClass?: string,
    @Query('search') search?: string,
    @Query('partFamily') partFamily?: string,
  ) {
    const pageNum = page ? parseInt(page) : 1;
    const limitNum = limit ? parseInt(limit) : 50;
    if (
      materialClass &&
      !(MATERIAL_CLASSES as readonly string[]).includes(materialClass)
    ) {
      throw new BadRequestException(
        `materialClass must be one of: ${MATERIAL_CLASSES.join(', ')}`,
      );
    }

    return this.rawMaterialsService.getEnhancedMaterials(
      {
        page: pageNum,
        limit: limitNum,
        ...(materialClass ? { materialClass } : {}),
        search,
        partFamily,
      },
      user.id,
      token,
    );
  }

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all raw materials' })
  @ApiResponse({
    status: 200,
    description: 'Raw materials retrieved successfully',
    type: RawMaterialListResponseDto,
  })
  async findAll(
    @Query() query: QueryRawMaterialsDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<RawMaterialListResponseDto> {
    return this.rawMaterialsService.findAll(query, user.id, token);
  }

  @OrgRole('viewer')
  @Get('filter-options')
  @ApiOperation({ summary: 'Get unique filter options for raw materials' })
  @ApiResponse({ status: 200, description: 'Filter options retrieved successfully' })
  async getFilterOptions(@CurrentUser() user: User, @AccessToken() token: string) {
    return this.rawMaterialsService.getFilterOptions(user.id, token);
  }

  @OrgRole('viewer')
  @Get('stated-match')
  @ApiOperation({
    summary:
      'The database material a stated material is, among the materials of a process',
  })
  async matchStated(
    @Query('stated') stated: string,
    @Query('processGroup') processGroup: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    if (
      typeof stated !== 'string' ||
      stated.trim() === '' ||
      typeof processGroup !== 'string' ||
      processGroup.trim() === ''
    ) {
      throw new BadRequestException(
        'Give the material as it is stated, and the process group.',
      );
    }
    return this.rawMaterialsService.matchStated(
      stated,
      processGroup.trim(),
      user.id,
      token,
    );
  }

  @OrgRole('viewer')
  @Get('process-material-groups')
  @ApiOperation({ summary: 'Process group <-> material group links' })
  async getProcessMaterialGroups(@AccessToken() token: string) {
    return this.rawMaterialsService.processMaterialGroups(token);
  }

  @OrgRole('viewer')
  @Get('aliases')
  @ApiOperation({
    summary:
      'Get all material aliases (alias_normalized -> raw_material_id), for client-side alias-aware search',
  })
  async getAliases(@AccessToken() token: string) {
    return this.rawMaterialsService.getAliases(token);
  }

  @OrgRole('viewer')
  @Get('stock-prices')
  @ApiOperation({
    summary: 'Material price by stock form and location (reference data, migration 833)',
  })
  async getStockPrices(
    @AccessToken() token: string,
    @Query('location') location?: string,
  ) {
    return this.rawMaterialsService.getStockPrices(token, location);
  }

  @Post('classes')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'The material class (Ferrous / Non-Ferrous / Plastic & Rubber) of each named material, exact match only',
  })
  async materialClasses(
    @Body() body: { names?: unknown },
    @AccessToken() token: string,
  ): Promise<Record<string, string | null>> {
    const names = Array.isArray(body.names)
      ? body.names.filter((n): n is string => typeof n === 'string')
      : [];
    if (names.length > 2000)
      throw new BadRequestException('At most 2000 names per request.');
    return this.rawMaterialsService.materialClassesFor(names, token);
  }

  @OrgRole('viewer')
  @Get('stock-forms')
  @ApiOperation({ summary: 'Stock forms a material can be priced by' })
  stockForms() {
    return { forms: this.stockPricesService.stockForms() };
  }

  @OrgRole('viewer')
  @Get(':id/stock-prices')
  @ApiOperation({ summary: 'Stock prices of a material, by form and location' })
  async getMaterialStockPrices(@Param('id') id: string, @AccessToken() token: string) {
    return this.stockPricesService.listForMaterial(id, token);
  }

  @OrgRole('viewer')
  @Get(':id/properties')
  @ApiOperation({
    summary: 'Get every property of a raw material, with its unit and source',
  })
  async getProperties(@Param('id') id: string, @AccessToken() token: string) {
    return this.rawMaterialsService.getProperties(id, token);
  }

  @OrgRole('viewer')
  @Get(':id/editor')
  @ApiOperation({
    summary: 'Everything the edit form shows for one material, in one response',
  })
  async getEditor(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.editorService.load(id, user.id, token);
  }

  @OrgRole('admin')
  @Put(':id/editor')
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({
    summary:
      'Save the edit form (core fields, property values, stock prices) in one transaction',
  })
  async saveEditor(
    @Param('id') id: string,
    @Body() body: SaveRawMaterialEditorDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ) {
    return this.editorService.save(id, body, user.id, token, organizationId);
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get raw material by ID' })
  @ApiResponse({
    status: 200,
    description: 'Raw material retrieved successfully',
    type: RawMaterialResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Raw material not found' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<RawMaterialResponseDto> {
    return this.rawMaterialsService.findOne(id, user.id, token);
  }

  @OrgRole('admin')
  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new raw material' })
  @ApiResponse({
    status: 201,
    description: 'Raw material created successfully',
    type: RawMaterialResponseDto,
  })
  async create(
    @Body() createRawMaterialDto: CreateRawMaterialDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<RawMaterialResponseDto> {
    return this.rawMaterialsService.create(
      createRawMaterialDto,
      user.id,
      token,
      organizationId,
    );
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete raw material' })
  @ApiResponse({ status: 200, description: 'Raw material deleted successfully' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.rawMaterialsService.remove(id, user.id, token);
  }

  @OrgRole('admin')
  @HttpCode(HttpStatus.OK)
  @Delete()
  @ApiOperation({
    summary:
      'Delete all raw materials for current user (administrators; needs ?confirm=delete-all)',
  })
  @ApiResponse({ status: 200, description: 'All raw materials deleted successfully' })
  async removeAll(
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @Query('confirm') confirm?: string,
  ) {
    requireBulkDeleteConfirmation(confirm);
    return this.audit.purged('raw_materials', async () => {
      const result = await this.rawMaterialsService.removeAll(user.id, token);
      return { ...result, deleted: result.deleted ?? 0 };
    });
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @OrgRole('admin')
  @Post('imports')
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Upload Excel file to bulk import raw materials' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({ status: 200, description: 'Excel file processed successfully' })
  @ApiResponse({ status: 400, description: 'Invalid file or data' })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_XLSX_UPLOAD_BYTES, files: 1 } }),
  )
  async uploadExcel(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<{
    message: string;
    created: number;
    failed: number;
    errors?: any[];
    dataWarnings?: string[];
  }> {
    this.logger.log(`Upload request received: ${file?.originalname || 'No file'}`);

    if (!file) {
      throw new BadRequestException('No file provided');
    }

    const allowedTypes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'text/csv',
    ];

    if (!allowedTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        'Invalid file type. Please upload an Excel (.xlsx, .xls) or CSV file',
      );
    }

    try {
      const workbook = await readWorkbook(file.buffer);

      if (!workbook.worksheets.length) {
        throw new BadRequestException('Excel file has no worksheets');
      }

      const findHeaderRow = (ws: ExcelJS.Worksheet): number => {
        for (let rowIndex = 1; rowIndex <= Math.min(5, ws.rowCount); rowIndex++) {
          const values = ws.getRow(rowIndex).values as any[];
          if (!values || values.length === 0) continue;
          const validHeaders = values.filter(
            (cell) =>
              cell &&
              typeof cell === 'string' &&
              (cell.toLowerCase().includes('material') ||
                cell.toLowerCase().includes('group') ||
                cell.toLowerCase().includes('grade') ||
                cell.toLowerCase().includes('location') ||
                cell.toLowerCase().includes('density') ||
                cell.toLowerCase().includes('temp')),
          );
          if (validHeaders.length >= 2) return rowIndex;
        }
        return 1;
      };

      const extractRows = (ws: ExcelJS.Worksheet): any[] => {
        const headerRowIndex = findHeaderRow(ws);
        const headers = ws.getRow(headerRowIndex).values as any[];
        const rows: any[] = [];
        for (let rowIndex = headerRowIndex + 1; rowIndex <= ws.rowCount; rowIndex++) {
          const values = ws.getRow(rowIndex).values as any[];
          if (!values || values.length === 0) continue;
          const rowData: any = {};
          headers.forEach((header, colIndex) => {
            if (header && colIndex > 0) rowData[header] = values[colIndex] ?? '';
          });
          if (Object.values(rowData).some((v) => v && v.toString().trim()))
            rows.push(rowData);
        }
        return rows;
      };

      const jsonData: any[] = [];
      for (const ws of workbook.worksheets) {
        if (ws.rowCount > 1) jsonData.push(...extractRows(ws));
      }

      if (!jsonData || jsonData.length === 0) {
        throw new BadRequestException(
          'Excel file is empty or has no data rows after headers',
        );
      }

      const finalRowKeys = Object.keys(jsonData[0]);
      if (finalRowKeys.length === 0) {
        throw new BadRequestException(
          `Invalid Excel format: No column headers found. ` +
            `Please ensure your Excel file has a header row with column names like "MaterialGroup", "Material", etc.`,
        );
      }

      if (jsonData.length > 0) {
        this.logger.debug('Excel columns found:', Object.keys(jsonData[0]));
        this.logger.debug('First row sample data:', JSON.stringify(jsonData[0], null, 2));
      }

      const getColumnValue = (row: any, ...columnNames: string[]): any => {
        for (const name of columnNames) {
          if (row[name] !== undefined && row[name] !== null && row[name] !== '') {
            return row[name];
          }
        }
        return undefined;
      };

      const parseNumeric = (value: any): number | undefined => {
        if (value === undefined || value === null || value === '') return undefined;
        const str = String(value).replace(/[%,]/g, '').trim();
        const num = parseFloat(str);
        return isNaN(num) ? undefined : num;
      };

      const mapShapeValue = (value: any): MaterialShape | undefined => {
        if (!value) return undefined;
        const shapeStr = String(value).toLowerCase().trim();

        const shapeMapping: Record<string, MaterialShape> = {
          granules: MaterialShape.GRANULES,
          pellets: MaterialShape.PELLETS,
          powder: MaterialShape.POWDER,
          flakes: MaterialShape.FLAKES,
          sheets: MaterialShape.SHEETS,
          rods: MaterialShape.RODS,
          tubes: MaterialShape.TUBES,
          profiles: MaterialShape.PROFILES,
          ingots: MaterialShape.INGOTS,
          bars: MaterialShape.BARS,
          plates: MaterialShape.PLATES,
          coils: MaterialShape.COILS,
          wire: MaterialShape.WIRE,
          foam: MaterialShape.FOAM,
          liquid: MaterialShape.LIQUID,
        };

        return shapeMapping[shapeStr] || undefined;
      };

      const validMaterials: CreateRawMaterialDto[] = [];
      const errors: any[] = [];

      for (const [index, row] of jsonData.entries()) {
        try {
          const rowData: any = row;

          const ferrousGroupRaw = getColumnValue(
            rowData,
            'GROUP\n(Ferrous/\nNon-Ferrous)',
          );
          let materialGroup: string;
          let materialTypeFromExcel: string | undefined;

          if (ferrousGroupRaw !== undefined) {
            materialGroup = 'Ferrous & Non-Ferrous';
            materialTypeFromExcel = getColumnValue(
              rowData,
              'MATERIAL\nTYPE',
              'MATERIAL TYPE',
              'MaterialType',
            );
          } else {
            materialTypeFromExcel = getColumnValue(
              rowData,
              'GROUP',
              'Group',
              'MaterialGroup',
              'Material Group',
              'material_group',
              'MATERIALGROUP',
              'Material Type',
              'MATERIAL TYPE',
              'MaterialType',
              'material_type',
            );
            const rawCategory = getColumnValue(
              rowData,
              'CATEGORY',
              'Category',
              'MaterialCategory',
              'Material Category',
            );
            materialGroup =
              typeof rawCategory === 'string' && rawCategory.trim()
                ? rawCategory.trim()
                : 'Plastic & Rubber';
          }

          const material = getColumnValue(
            rowData,
            'DESCRIPTION\n(Material Name)',
            'DESCRIPTION (Material Name)',
            'MATERIAL NAME',
            'Material Name',
            'Material',
            'MaterialDescription',
            'Material Description',
            'material',
            'material_description',
            'MATERIAL',
          );

          if (!materialGroup || !material) {
            const availableColumns = Object.keys(rowData).join(', ');
            const foundMaterialGroup = !!materialGroup;
            const foundMaterial = !!material;

            throw new Error(
              `Missing required fields. ` +
                `MaterialGroup: ${foundMaterialGroup ? '✓ Found' : '✗ Missing'}, ` +
                `Material: ${foundMaterial ? '✓ Found' : '✗ Missing (looking for MaterialDescription too)'}. ` +
                `Available columns: ${availableColumns}`,
            );
          }

          const specificHeatRaw = getColumnValue(
            rowData,
            'SPECIFIC HEAT\n(J/g·°C)',
            'SPECIFIC HEAT (J/g·°C)',
            'Specific Heat (J/g·°C)',
            'Specific Heat (J/g°C)',
            'Specific Heat of Melt',
            'Specific Heat of Melt (J / g * °C)',
            'Specific Heat of Melt (J / g * Â°C)',
            'SpecificHeatMelt',
            'specific_heat_melt',
            'Specific Heat',
            'Sp. Heat',
          );
          const thermalCondRaw = getColumnValue(
            rowData,
            'THERMAL COND.\n(W/m·°C)',
            'THERMAL COND. (W/m·°C)',
            'Thermal Cond. (W/m·°C)',
            'Thermal Cond (W/m°C)',
            'Thermal Cond (W/m·°C)',
            'Thermal Conductivity of Melt',
            'Thermal Conductivity of Melt (Watts / m * °C)',
            'Thermal Conductivity of Melt (Watts / m * Â°C)',
            'ThermalConductivityMelt',
            'thermal_conductivity_melt',
            'Thermal Conductivity',
            'Thermal Cond.',
            'Thermal Cond',
          );

          if (index === 0) {
            this.logger.debug('Row 1 extracted values:');
            this.logger.debug(`  Specific Heat raw: ${specificHeatRaw}`);
            this.logger.debug(`  Thermal Cond raw: ${thermalCondRaw}`);
            this.logger.debug(`  Specific Heat parsed: ${parseNumeric(specificHeatRaw)}`);
            this.logger.debug(`  Thermal Cond parsed: ${parseNumeric(thermalCondRaw)}`);
          }

          const createDto: CreateRawMaterialDto = {
            materialGroup,
            material,
            materialType: materialTypeFromExcel,
            materialGrade: getColumnValue(
              rowData,
              'GRADE /\nCONDITION',
              'GRADE / CONDITION',
              'Grade',
              'MaterialGrade',
              'Material Grade',
              'material_grade',
            ),
            matlState: getColumnValue(
              rowData,
              'TYPE\n(State)',
              'TYPE (State)',
              'Material State',
              'matlState',
              'State',
            ),
            stockForm: getColumnValue(
              rowData,
              'SHAPE /\nSTOCK FORM',
              'SHAPE / STOCK FORM',
              'Shape / Stock Form',
              'Stock Form',
              'StockForm',
              'stock_form',
            ),
            regrinding: this.convertBooleanToYesNo(
              getColumnValue(rowData, 'REGRINDING', 'Regrinding', 'regrinding'),
            ),
            regrindingPercentage: parseNumeric(
              getColumnValue(
                rowData,
                'REGRIND %',
                'Regrind %',
                'Regrinding %',
                'Regrinding%',
                'Regrinding Percentage',
                'regrinding_percentage',
                'RegrindingPercentage',
              ),
            ),
            clampingPressureMpa: parseNumeric(
              getColumnValue(
                rowData,
                'CLAMP PRESSURE\n(MPa)',
                'CLAMP PRESSURE (MPa)',
                'Clamp Pressure (MPa)',
                'Clamping Pressure (MPa)',
                'ClampingPressureMpa',
                'clamping_pressure_mpa',
              ),
            ),
            ejectDeflectionTempC: parseNumeric(
              getColumnValue(
                rowData,
                'EJECT DEFLECT\nTEMP (°C)',
                'EJECT DEFLECT TEMP (°C)',
                'Eject Deflect T (°C)',
                'Eject Deflection Temp (°C)',
                'EjectDeflectionTempC',
                'eject_deflection_temp_c',
              ),
            ),
            meltingTempC: parseNumeric(
              getColumnValue(
                rowData,
                'MELTING\nTEMP (°C)',
                'MELTING TEMP (°C)',
                'Melting Temp (°C)',
                'MeltingTempC',
                'melting_temp_c',
              ),
            ),
            moldTempC: parseNumeric(
              getColumnValue(
                rowData,
                'MOLD\nTEMP (°C)',
                'MOLD TEMP (°C)',
                'Mold Temp (°C)',
                'MoldTempC',
                'mold_temp_c',
              ),
            ),
            densityKgM3: parseNumeric(
              getColumnValue(
                rowData,
                'DENSITY\n(kg/m³)',
                'DENSITY (kg/m³)',
                'Density (kg/m³)',
                'DensityKgM3',
                'density_kg_m3',
              ),
            ),
            specificHeatMelt: parseNumeric(specificHeatRaw),
            thermalConductivityMelt: parseNumeric(thermalCondRaw),
            currency: 'USD' as any,
            costFrance: parseNumeric(
              getColumnValue(
                rowData,
                'FRANCE',
                'COST\nFrance\n(USD/kg)',
                'COST France (USD/kg)',
                'Cost France (USD/kg)',
                'France Cost (USD)',
                'France Cost (USD/kg)',
              ),
            ),
            costGermany: parseNumeric(
              getColumnValue(
                rowData,
                'GERMANY',
                'COST\nGermany\n(USD/kg)',
                'COST Germany (USD/kg)',
                'Cost Germany (USD/kg)',
                'Germany Cost (USD)',
                'Germany Cost (USD/kg)',
              ),
            ),
            costWEurope: parseNumeric(
              getColumnValue(
                rowData,
                'W. EUROPE',
                'COST\nW. Europe\n(USD/kg)',
                'COST W. Europe (USD/kg)',
                'Cost W. Europe (USD/kg)',
                'W. Europe Cost (USD)',
                'W. Europe Cost (USD/kg)',
              ),
            ),
            costUsa: parseNumeric(
              getColumnValue(
                rowData,
                'USA',
                'COST\nUSA\n(USD/kg)',
                'COST USA (USD/kg)',
                'Cost USA (USD/kg)',
                'USA Cost (USD)',
                'USA Cost (USD/kg)',
              ),
            ),
            costIndia: parseNumeric(
              getColumnValue(
                rowData,
                'INDIA',
                'COST\nIndia\n(USD/kg)',
                'COST India (USD/kg)',
                'Cost India (USD/kg)',
                'India Cost (USD)',
                'India Cost (USD/kg)',
              ),
            ),
            costEEurope: parseNumeric(
              getColumnValue(
                rowData,
                'E. EUROPE',
                'COST\nE. Europe\n(USD/kg)',
                'COST E. Europe (USD/kg)',
                'Cost E. Europe (USD/kg)',
                'E. Europe Cost (USD)',
                'E. Europe Cost (USD/kg)',
              ),
            ),
            costChina: parseNumeric(
              getColumnValue(
                rowData,
                'CHINA',
                'COST\nChina\n(USD/kg)',
                'COST China (USD/kg)',
                'Cost China (USD/kg)',
                'China Cost (USD)',
                'China Cost (USD/kg)',
              ),
            ),
            costMexico: parseNumeric(
              getColumnValue(
                rowData,
                'MEXICO',
                'COST\nMexico\n(USD/kg)',
                'COST Mexico (USD/kg)',
                'Cost Mexico (USD/kg)',
                'Mexico Cost (USD)',
                'Mexico Cost (USD/kg)',
              ),
            ),
            cost: parseNumeric(
              getColumnValue(
                rowData,
                'INDIA',
                'COST\nIndia\n(USD/kg)',
                'COST India (USD/kg)',
                'India Cost (USD)',
                'Unit Cost ($)',
                'Unit Cost',
                'Cost',
                'cost',
                'COST',
              ),
            ),
            density: parseNumeric(
              getColumnValue(
                rowData,
                'DENSITY\n(g/cm³)',
                'DENSITY (g/cm³)',
                'Density (g/cm³)',
                'Density',
                'density',
                'DENSITY',
              ),
            ),
            ultimate_tensile_strength: parseNumeric(
              getColumnValue(
                rowData,
                'UTS\n(MPa)',
                'UTS (MPa)',
                'UltimateTensileStrength',
                'Ultimate Tensile Strength',
                'UTS (MPa)',
                'UTS',
                'ultimate_tensile_strength',
              ),
            ),
            yield_tensile_strength: parseNumeric(
              getColumnValue(
                rowData,
                'YTS\n(MPa)',
                'YTS (MPa)',
                'Yield Strength (MPa)',
                'YeildTensileStrength',
                'Yield Tensile Strength',
                'Yield Strength',
                'YTS',
                'yield_tensile_strength',
              ),
            ),
            shearing_strength: parseNumeric(
              getColumnValue(
                rowData,
                'SHEAR\n(MPa)',
                'SHEAR (MPa)',
                'Shear Strength (MPa)',
                'ShearingStrength',
                'Shearing Strength',
                'Shear Strength',
                'Shear',
                'shearing_strength',
              ),
            ),
            astm_standard: getColumnValue(
              rowData,
              'ASTM',
              'ASTM Standard',
              'ASTM_Standard',
              'astm_standard',
            ),
            din_standard: getColumnValue(
              rowData,
              'DIN',
              'DIN Standard',
              'DIN_Standard',
              'din_standard',
            ),
            en_standard: getColumnValue(
              rowData,
              'EN',
              'EN Standard',
              'EN_Standard',
              'en_standard',
            ),
            jis_standard: getColumnValue(
              rowData,
              'JIS',
              'JIS Standard',
              'JIS_Standard',
              'jis_standard',
            ),
            hardness: parseNumeric(
              getColumnValue(rowData, 'Hardness', 'HARDNESS', 'hardness'),
            ),
            hardnessSystem: getColumnValue(
              rowData,
              'Hardness System',
              'HARDNESS SYSTEM',
              'Hardness_System',
              'hardnessSystem',
              'hardness_system',
            ),
            cutCode: parseNumeric(
              getColumnValue(
                rowData,
                'Cut Code',
                'CUT CODE',
                'Cut_Code',
                'cutCode',
                'cut_code',
              ),
            ),
            shape: mapShapeValue(
              getColumnValue(
                rowData,
                'SHAPE /\nSTOCK FORM',
                'SHAPE / STOCK FORM',
                'Shape / Stock Form',
                'Shape',
                'shape',
                'SHAPE',
              ),
            ),
          };

          validMaterials.push(createDto);

          if ((index + 1) % 50 === 0) {
            this.logger.debug(`Processed ${index + 1} rows...`);
          }
        } catch (error) {
          const errorDetail = {
            row: index + 2,
            message: error?.message || String(error),
            type: error?.name || 'Error',
            stack: error?.stack?.split('\n').slice(0, 3).join('\n'),
            columns: Object.keys(row),
            sampleData: {
              MaterialGroup: getColumnValue(row, 'MaterialGroup', 'Material Group'),
              Material: getColumnValue(row, 'Material'),
              Grade: getColumnValue(row, 'MaterialGrade', 'Material Grade', 'Grade'),
            },
          };

          errors.push(errorDetail);

          if (errors.length <= 5) {
            // Error details tracked for row processing
          }
        }
      }

      this.logger.log(
        `Validation complete: ${validMaterials.length} valid, ${errors.length} failed`,
      );

      const dataWarnings: string[] = [];
      validMaterials.forEach((dto, i) => {
        const missing: string[] = [];
        if (!dto.densityKgM3 && !dto.density) missing.push('Density');
        if (!dto.costIndia && !dto.cost) missing.push('India cost');
        if (missing.length > 0) {
          dataWarnings.push(
            `Row ${i + 2} (${dto.material}): missing ${missing.join(', ')}`,
          );
        }
      });

      let created = 0;
      if (validMaterials.length > 0) {
        this.logger.log(`Starting batch insert of ${validMaterials.length} materials...`);
        try {
          created = await this.rawMaterialsService.createBatch(
            validMaterials,
            user.id,
            token,
            organizationId,
          );
          this.logger.log(`Batch insert complete: ${created} materials created`);
        } catch (error) {
          this.logger.error(`Batch insert failed: ${error.message}`);
          throw new BadRequestException(`Batch insert failed: ${error.message}`);
        }
      }

      const failed = errors.length;

      this.logger.log(
        `Upload complete: ${created} created, ${failed} failed out of ${jsonData.length} total rows`,
      );

      if (failed > 0) {
        this.logger.debug(`Failed rows: ${errors.map((e) => e.row).join(', ')}`);
      }
      if (dataWarnings.length > 0) {
        this.logger.warn(
          `${dataWarnings.length} rows imported with missing physical properties`,
        );
      }

      return {
        message: `Excel file processed: ${created} materials created, ${failed} failed`,
        created,
        failed,
        errors: failed > 0 ? errors : undefined,
        dataWarnings: dataWarnings.length > 0 ? dataWarnings : undefined,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(`Failed to process Excel file: ${error.message}`);
    }
  }

  private convertBooleanToYesNo(value: any): string | undefined {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }

    const str = String(value).toLowerCase().trim();

    if (value === true || str === 'true' || str === '1' || str === 'yes') {
      return 'Yes';
    }

    if (value === false || str === 'false' || str === '0' || str === 'no') {
      return 'No';
    }

    if (str === 'yes' || str === 'no') {
      return str.charAt(0).toUpperCase() + str.slice(1);
    }

    return undefined;
  }
}
