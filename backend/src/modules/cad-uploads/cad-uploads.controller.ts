import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Body,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiProperty,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { memoryStorage } from 'multer';

import { type CadUploadRow } from './cad-upload.types';
import { CadUploadsService } from './cad-uploads.service';
import { type CadUploadDrawingRow } from './pack-drawings.service';
import { OrgRole } from '../../common/authz/authz-policy';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationContextGuard } from '../../common/guards/organization-context.guard';
import { MAX_CAD_FILE_BYTES } from '../../common/upload-limits';

import type { Response } from 'express';

function drawingView(row: CadUploadDrawingRow) {
  return {
    path: row.path,
    sizeBytes: row.size_bytes,
    attached: row.storage_path !== null,
    pairedWith: row.paired_name,
    pairedBy: row.paired_by,
    partKey: row.paired_definition,
    bomItemId: row.bom_item_id,
    reason: row.reason,
    states: null,
    readError: null,
  };
}

function view(row: CadUploadRow, drawings: CadUploadDrawingRow[] = []) {
  return {
    id: row.id,
    bomId: row.bom_id,
    fileName: row.file_name,
    status: row.status,
    attempts: row.attempts,
    errorCode: row.error_code,
    errorDetail: row.error_detail,
    createdItemIds: row.created_item_ids,
    held: row.held,
    approvedAt: row.approved_at,
    result: row.result,
    drawings: drawings.map(drawingView),
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export class ApproveCadUploadDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The BOM the held upload is put in: one the caller can see',
  })
  @IsUUID()
  bomId!: string;
}

@ApiTags('CAD uploads')
@UseGuards(OrganizationContextGuard)
@ApiBearerAuth()
@OrgRole('member')
@Controller({ path: 'cad-uploads', version: '1' })
export class CadUploadsController {
  constructor(private readonly uploads: CadUploadsService) {}

  @Post()
  @ApiOperation({
    summary:
      'Upload a .zip of STEP, Parasolid and STL files, or one STEP, Parasolid (.x_t / .x_b) or STL file; it is processed in the background',
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_CAD_FILE_BYTES },
    }),
  )
  async create(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { bomId?: string; held?: string },
    @CurrentUser() user: { id: string },
    @AccessToken() token: string,
    @CurrentOrganization() organizationId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!file)
      throw new BadRequestException({
        code: 'no_file',
        message: 'Attach the file as "file".',
      });
    const held = body.held === 'true';
    if (!held && !body.bomId)
      throw new BadRequestException({ code: 'no_bom', message: 'bomId is required.' });
    if (held && body.bomId)
      throw new BadRequestException({
        code: 'held_with_bom',
        message: 'A held upload names its BOM when it is approved, not before.',
      });
    const { upload, duplicate } = await this.uploads.create({
      fileName: file.originalname,
      bytes: file.buffer,
      ...(held ? { held } : { bomId: body.bomId }),
      userId: user.id,
      organizationId,
      token,
    });
    res.status(duplicate ? 200 : 201);
    return {
      ...view(upload, duplicate ? await this.uploads.drawings(upload.id, token) : []),
      duplicate,
    };
  }

  @Post(':id/approvals')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Put a held upload in a BOM: its parts are created from its reading, with no second analysis',
  })
  @ApiResponse({
    status: 409,
    description: 'upload_already_approved, upload_failed or upload_already_in_bom',
  })
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveCadUploadDto,
    @CurrentUser() user: { id: string },
    @AccessToken() token: string,
  ) {
    return view(
      await this.uploads.approve(id, body.bomId, user.id, token),
      await this.uploads.drawings(id, token),
    );
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({
    summary:
      'Status of an upload: queued, running, done (with the result) or failed (with a code)',
  })
  async get(@Param('id', ParseUUIDPipe) id: string, @AccessToken() token: string) {
    return view(
      await this.uploads.get(id, token),
      await this.uploads.drawings(id, token),
    );
  }
}
