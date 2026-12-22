import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UploadedFiles,
  UseInterceptors,
  BadRequestException,
  Logger,
  Patch,
  UseGuards,
  ParseUUIDPipe,
  ParseEnumPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { BOMItemsService } from './bom-items.service';
import { BOMItemResponseDto, BOMItemListResponseDto } from './dto/bom-item-response.dto';
import {
  CreateBOMItemDto,
  UpdateBOMItemDto,
  QueryBOMItemsDto,
  ReorderBOMItemsDto,
  UpdateBOMItemThumbnailDto,
  withoutClientFilePaths,
} from './dto/bom-items.dto';
import { FileStorageService } from './services/file-storage.service';
import { PartModelFileService } from './services/part-model-file.service';
import {
  SIGNED_URL_TTL_SEC,
  getReusableSignedUrl,
  rememberSignedUrl,
} from './services/signed-url-cache';
import { AuditService } from '../../common/audit/audit.service';
import { OrgRole } from '../../common/authz/authz-policy';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationContextGuard } from '../../common/guards/organization-context.guard';
import { cappedMemoryStorage } from '../../common/http/capped-memory-storage';
import { MAX_CAD_FILE_BYTES } from '../../common/upload-limits';

interface User {
  id: string;
  email?: string;
  [key: string]: any;
}

const SIGNED_FILE_TYPES = { TWO_D: '2d', THREE_D: '3d' } as const;

@ApiTags('BOM Items')
@ApiBearerAuth()
@OrgRole('member')
@Controller({ path: 'bom-items', version: '1' })
export class BOMItemsController {
  private readonly logger = new Logger(BOMItemsController.name);

  constructor(
    private readonly bomItemsService: BOMItemsService,
    private readonly fileStorageService: FileStorageService,
    private readonly modelFiles: PartModelFileService,
    private readonly audit: AuditService,
  ) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'Get all BOM items' })
  @ApiResponse({
    status: 200,
    description: 'One page of BOM items, newest first, with the count of all that match',
    type: BOMItemListResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'A filter is not valid: the answer names the field',
  })
  async findAll(
    @Query() query: QueryBOMItemsDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<BOMItemListResponseDto> {
    const { bomId, search, itemType, page, limit } = query;
    return this.bomItemsService.findAll(
      bomId,
      search,
      itemType,
      page,
      limit,
      user.id,
      token,
    );
  }

  @OrgRole('viewer')
  @Get('material-density')
  @ApiOperation({
    summary: 'Look up density for a material grade from the reference table',
  })
  @ApiResponse({ status: 200, description: 'Density result' })
  async getMaterialDensity(
    @Query('grade') grade: string,
    @AccessToken() token: string,
  ): Promise<{
    density_g_cm3: number | null;
    material_name: string | null;
    material_grade: string | null;
  }> {
    try {
      return await this.bomItemsService.materialDensity(grade ?? '', token);
    } catch (error) {
      this.logger.warn(
        `Material density lookup failed for "${grade}": ${error instanceof Error ? error.message : String(error)}`,
      );
      return { density_g_cm3: null, material_name: null, material_grade: null };
    }
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get BOM item by ID' })
  @ApiResponse({
    status: 200,
    description: 'BOM item retrieved successfully',
    type: BOMItemResponseDto,
  })
  @ApiResponse({ status: 404, description: 'BOM item not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<BOMItemResponseDto> {
    return this.bomItemsService.findOne(id, user.id, token);
  }

  @Post()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({ summary: 'Create new BOM item' })
  @ApiResponse({
    status: 201,
    description: 'BOM item created successfully',
    type: BOMItemResponseDto,
  })
  async create(
    @Body() createBOMItemDto: CreateBOMItemDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
  ): Promise<BOMItemResponseDto> {
    try {
      if (!user?.id) {
        throw new BadRequestException('User authentication required');
      }
      return await this.bomItemsService.create(
        withoutClientFilePaths(createBOMItemDto),
        user.id,
        token,
        organizationId,
      );
    } catch (error) {
      this.logger.error(`Failed to create BOM item: ${error.message}`, error.stack);
      throw error;
    }
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update BOM item' })
  @ApiResponse({
    status: 200,
    description: 'BOM item updated successfully',
    type: BOMItemResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateBOMItemDto: UpdateBOMItemDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<BOMItemResponseDto> {
    return this.bomItemsService.update(
      id,
      withoutClientFilePaths(updateBOMItemDto),
      user.id,
      token,
    );
  }

  @HttpCode(HttpStatus.OK)
  @Delete(':id/force')
  @OrgRole('admin')
  @ApiOperation({
    summary:
      'Force delete a BOM item still used in production lots (organization admins)',
  })
  @ApiResponse({
    status: 200,
    description: 'BOM item deleted; how many lot materials and lots referenced it',
  })
  @ApiResponse({ status: 403, description: "Not an admin of the item's organization" })
  async forceRemove(
    @Param('id', ParseUUIDPipe) id: string,
    @AccessToken() token: string,
  ) {
    return this.bomItemsService.forceRemove(id, token);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete BOM item' })
  @ApiResponse({ status: 204, description: 'BOM item deleted' })
  @ApiResponse({ status: 404, description: 'BOM item not found' })
  @ApiResponse({
    status: 409,
    description:
      "The item is used in another member's production lot, or other data refers to it: the answer says which",
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.audit.auditedRowChange('bom_items', id, 'bom_item.deleted', async () =>
      this.bomItemsService.remove(id, user.id, token),
    );
  }

  @Patch(':id/thumbnail')
  @ApiOperation({
    summary: 'Persist thumbnail URL for a BOM item (captured from 3D viewer)',
  })
  @ApiResponse({ status: 200, description: 'Thumbnail saved' })
  @ApiResponse({
    status: 400,
    description: 'Not a PNG, JPEG or WebP data URL, or too large',
  })
  @ApiResponse({ status: 404, description: 'BOM item not found' })
  async updateThumbnail(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateBOMItemThumbnailDto,
    @AccessToken() token: string,
  ): Promise<{ ok: true }> {
    return this.bomItemsService.updateThumbnailUrl(id, body.thumbnailUrl, token);
  }

  @Patch(':id/scenario-overrides')
  @ApiOperation({
    summary:
      'Merge Cost Guide manual overrides (e.g. sheetThicknessMm) — a null value clears that key, reverting to the CAD/auto-detected value',
  })
  @ApiResponse({
    status: 200,
    description: 'Scenario overrides updated successfully',
    type: BOMItemResponseDto,
  })
  async patchScenarioOverrides(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() patch: Record<string, unknown>,
    @AccessToken() token: string,
  ): Promise<BOMItemResponseDto> {
    return this.bomItemsService.patchScenarioOverrides(id, patch, token);
  }

  @Patch('reorder')
  @ApiOperation({ summary: 'Update BOM items sort order (drag and drop)' })
  @ApiResponse({ status: 200, description: 'Every item listed has its new place' })
  @ApiResponse({
    status: 400,
    description:
      'The list is empty, too long, names an item twice, or a place is not a whole number from 0',
  })
  @ApiResponse({
    status: 404,
    description: 'An item listed was not found: no order was changed',
  })
  async updateSortOrder(
    @Body() body: ReorderBOMItemsDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.bomItemsService.updateSortOrder(body.items, user.id, token);
  }

  @OrgRole('viewer')
  @Get(':id/file-url/original')
  @ApiOperation({ summary: 'Get signed URL for the 3D file exactly as it was uploaded' })
  @ApiResponse({ status: 200, description: 'Signed URL generated successfully' })
  async getOriginalFileUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<{ url: string }> {
    const bomItem = await this.bomItemsService.findOne(id, user.id, token);
    const path = bomItem.fileStepPath ?? bomItem.file3dPath;
    if (!path) throw new BadRequestException('No 3D file found for this item');
    return { url: await this.fileStorageService.getSignedUrl(path, 3600) };
  }

  @OrgRole('viewer')
  @Get(':id/file-url/:fileType')
  @ApiOperation({ summary: 'Get signed URL for BOM item file' })
  @ApiResponse({ status: 200, description: 'Signed URL generated successfully' })
  async getFileUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileType', new ParseEnumPipe(SIGNED_FILE_TYPES)) fileType: '2d' | '3d',
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<{ url: string }> {
    const filePath = await this.bomItemsService.findFilePath(id, fileType, token);

    if (!filePath) {
      throw new BadRequestException(`No ${fileType} file found for this item`);
    }

    const cacheKey = `${user.id}:${filePath}`;
    const reused = getReusableSignedUrl(cacheKey);
    if (reused) return { url: reused };

    const signedUrl = await this.fileStorageService.getSignedUrl(
      filePath,
      SIGNED_URL_TTL_SEC,
    );
    rememberSignedUrl(cacheKey, signedUrl, SIGNED_URL_TTL_SEC);

    return { url: signedUrl };
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/files')
  @ApiOperation({
    summary: 'Upload 2D/3D/DXF files for BOM item',
  })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({
    status: 200,
    description: 'Files uploaded successfully',
    type: BOMItemResponseDto,
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'file2d', maxCount: 1 },
        { name: 'file3d', maxCount: 1 },
        { name: 'fileDxf', maxCount: 1 },
      ],
      {
        storage: cappedMemoryStorage(),
        limits: { fileSize: MAX_CAD_FILE_BYTES },
      },
    ),
  )
  async uploadFiles(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles()
    files: { file2d?: any[]; file3d?: any[]; fileDxf?: any[] },
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ): Promise<BOMItemResponseDto> {
    if (!files?.file2d?.[0] && !files?.file3d?.[0] && !files?.fileDxf?.[0]) {
      throw new BadRequestException('No files provided');
    }

    const bomItem = await this.bomItemsService.findOne(id, user.id, token);

    const projectId = await this.bomItemsService.getProjectIdForBOM(bomItem.bomId, token);

    const updateData: UpdateBOMItemDto = {};

    if (files.file2d?.[0]) {
      const file2d = files.file2d[0];
      const uploadResult = await this.fileStorageService.uploadFile(
        {
          fieldname: file2d.fieldname,
          originalname: file2d.originalname,
          encoding: file2d.encoding,
          mimetype: file2d.mimetype,
          size: file2d.size,
          buffer: file2d.buffer,
        },
        '2d',
        user.id,
        projectId,
        id,
      );
      updateData.file2dPath = uploadResult.storagePath;
    }

    if (files.file3d?.[0]) {
      const file3d = files.file3d[0];
      Object.assign(
        updateData,
        await this.modelFiles.store(
          {
            fieldname: file3d.fieldname,
            originalname: file3d.originalname,
            encoding: file3d.encoding,
            mimetype: file3d.mimetype,
            size: file3d.size,
            buffer: file3d.buffer,
          },
          user.id,
          projectId,
          id,
        ),
      );
    }

    if (files.fileDxf?.[0]) {
      const fileDxf = files.fileDxf[0];
      const uploadResult = await this.fileStorageService.uploadFile(
        {
          fieldname: fileDxf.fieldname,
          originalname: fileDxf.originalname,
          encoding: fileDxf.encoding,
          mimetype: fileDxf.mimetype,
          size: fileDxf.size,
          buffer: fileDxf.buffer,
        },
        'dxf',
        user.id,
        projectId,
        id,
      );
      updateData.fileDxfPath = uploadResult.storagePath;
    }

    return this.bomItemsService.update(id, updateData, user.id, token);
  }
}
