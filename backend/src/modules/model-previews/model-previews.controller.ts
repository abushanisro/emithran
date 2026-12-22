import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { isUUID } from 'class-validator';

import { ModelPreviewsService } from './model-previews.service';
import { OrgRole } from '../../common/authz/authz-policy';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { PreviewStatus } from './model-preview';

export class ModelPreviewDto {
  @ApiProperty({
    enum: ['none', 'preparing', 'ready', 'failed'],
    description:
      'none: the part has no 3D model that can be drawn. preparing: its mesh is being made, ask again shortly. ready: draw modelUrl. failed: see message.',
  })
  status!: PreviewStatus;

  @ApiPropertyOptional({
    description:
      'The mesh a browser draws (STL), as a link good for an hour. Present when ready.',
  })
  modelUrl?: string;

  @ApiPropertyOptional({
    description:
      "The mesh's file name, as the person named the model. Present when ready.",
  })
  fileName?: string;

  @ApiPropertyOptional({
    description:
      'A picture of the model, to show while the mesh downloads. Present when ready and a picture could be drawn.',
  })
  posterUrl?: string;

  @ApiPropertyOptional({
    description: 'Why the model could not be prepared. Present when failed.',
  })
  message?: string;
}

@ApiTags('Model previews')
@ApiBearerAuth()
@Controller({ path: 'bom-items/:id/model-preview', version: '1' })
export class ModelPreviewsController {
  constructor(private readonly previews: ModelPreviewsService) {}

  @Get()
  @OrgRole('viewer')
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @ApiOperation({
    summary:
      "Where the part's 3D model stands for viewing, with the mesh and poster links once it is ready.",
  })
  @ApiResponse({ status: 200, type: ModelPreviewDto })
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string },
    @AccessToken() token: string,
  ): Promise<ModelPreviewDto> {
    return this.previews.of(id, { userId: user.id, token });
  }

  @Post('retries')
  @HttpCode(200)
  @OrgRole('member')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Try again to prepare a model that could not be prepared. A model that is ready or being prepared is left as it is.',
  })
  @ApiResponse({ status: 200, type: ModelPreviewDto })
  retry(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string },
    @AccessToken() token: string,
  ): Promise<ModelPreviewDto> {
    return this.previews.of(id, { userId: user.id, token }, true);
  }
}

export class ModelViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The file the part shows as its 3D model: the mesh once it is prepared.',
  })
  file3dPath!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The CAD file the analysis reads.',
  })
  fileStepPath!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The part's picture, as a PNG data URL.",
  })
  thumbnailUrl!: string | null;
}

export class ModelViewsDto {
  @ApiProperty({ type: [ModelViewDto] })
  items!: ModelViewDto[];
}

export const MAX_MODEL_VIEW_IDS = 100;

export function parseItemIds(raw: string | undefined): string[] {
  const ids = [
    ...new Set(
      (raw ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length === 0)
    throw new BadRequestException(
      'itemIds is required: the ids of the parts, separated by commas',
    );
  if (ids.length > MAX_MODEL_VIEW_IDS)
    throw new BadRequestException(`itemIds holds more than ${MAX_MODEL_VIEW_IDS} ids`);
  if (!ids.every((id) => isUUID(id)))
    throw new BadRequestException('itemIds holds a value that is not an id');
  return ids;
}

@ApiTags('Model previews')
@ApiBearerAuth()
@Controller({ path: 'model-views', version: '1' })
export class ModelViewsController {
  constructor(private readonly previews: ModelPreviewsService) {}

  @Get()
  @OrgRole('viewer')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'The shown model file and the picture of up to 100 parts, for the rows of a list whose model is being prepared.',
  })
  @ApiQuery({
    name: 'itemIds',
    description: 'The ids of the parts, separated by commas (at most 100).',
  })
  @ApiResponse({ status: 200, type: ModelViewsDto })
  async list(
    @Query('itemIds') itemIds: string | undefined,
    @CurrentUser() user: { id: string },
    @AccessToken() token: string,
  ): Promise<ModelViewsDto> {
    return {
      items: await this.previews.views(parseItemIds(itemIds), { userId: user.id, token }),
    };
  }
}
