import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsString,
  IsOptional,
  IsUUID,
  IsNumber,
  IsEnum,
  IsPositive,
  Matches,
  MaxLength,
  Min,
  Max,
  IsIn,
  ValidateNested,
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import { PAGE_LIMIT_PICKER_MAX } from '../../../common/dto/page-query';
import { Type } from 'class-transformer';
import { MAX_PART_FEATURE_COUNT } from '../feature-graph-bounds';

export const BOM_ITEM_SEARCH_MAX = 200;
export const BOM_ITEM_PAGE_MAX = 100_000;
export const BOM_ITEM_REORDER_MAX = PAGE_LIMIT_PICKER_MAX;
export const BOM_ITEM_SORT_ORDER_MAX = 1_000_000;
export const BOM_ITEM_THUMBNAIL_MAX = 256_000;

export enum BOMItemType {
  ASSEMBLY = 'assembly',
  SUB_ASSEMBLY = 'sub_assembly',
  CHILD_PART = 'child_part',
  SPECIFICATION = 'specification',
}

function IsUnitCostValidForMakeBuy(validationOptions?: ValidationOptions) {
  return function (object: Object, propertyName: string) {
    registerDecorator({
      name: 'isUnitCostValidForMakeBuy',
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      validator: {
        validate(value: any, args: ValidationArguments) {
          const obj = args.object as any;
          if (obj.makeBuy === 'make' && value && value !== 0) {
            return false;
          }
          return true;
        },
        defaultMessage(args: ValidationArguments) {
          return 'unit_cost can only be non-zero when make_buy is set to "buy"';
        },
      },
    });
  };
}

export class CreateBOMItemDto {
  @ApiProperty({ example: 'bom-uuid' })
  @IsUUID()
  bomId: string;

  @ApiProperty({ example: 'Cylinder Head Assembly' })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ example: 'CH-2024-001' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  partNumber?: string;

  @ApiPropertyOptional({ example: 'Main cylinder head with integrated cooling channels' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: BOMItemType, example: BOMItemType.ASSEMBLY })
  @IsEnum(BOMItemType)
  itemType: BOMItemType;

  @ApiPropertyOptional({ example: 'parent-item-uuid' })
  @IsOptional()
  @IsUUID()
  parentItemId?: string;

  @ApiProperty({ example: 2, exclusiveMinimum: true, minimum: 0 })
  @IsNumber()
  @IsPositive({ message: 'Quantity must be greater than 0' })
  quantity: number;

  @ApiProperty({ example: 10000, required: false })
  @IsOptional()
  @IsNumber()
  @Min(1)
  annualVolume?: number;

  @ApiPropertyOptional({ example: 'pcs' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  unit?: string;

  @ApiPropertyOptional({ example: 'Cast Iron' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  material?: string;

  @ApiPropertyOptional({ example: 'EN-GJL-250' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  materialGrade?: string;

  @ApiPropertyOptional({
    example: 'make',
    description: 'Make or buy decision: make (manufacturing) or buy (purchasing)',
  })
  @IsOptional()
  @IsIn(['make', 'buy'])
  makeBuy?: string;

  @ApiPropertyOptional({
    example: 1250.5,
    description: 'Unit cost in INR for purchased parts (when makeBuy is buy)',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @IsUnitCostValidForMakeBuy()
  unitCost?: number;

  @ApiPropertyOptional({ example: 1.5, description: 'Part weight in kg' })
  @IsOptional()
  @IsNumber()
  weight?: number;

  @ApiPropertyOptional({ example: 100.0, description: 'Maximum length in mm' })
  @IsOptional()
  @IsNumber()
  maxLength?: number;

  @ApiPropertyOptional({ example: 50.0, description: 'Maximum width in mm' })
  @IsOptional()
  @IsNumber()
  maxWidth?: number;

  @ApiPropertyOptional({ example: 30.0, description: 'Maximum height in mm' })
  @IsOptional()
  @IsNumber()
  maxHeight?: number;

  @ApiPropertyOptional({ example: 5000.0, description: 'Surface area in mm2' })
  @IsOptional()
  @IsNumber()
  surfaceArea?: number;

  @ApiPropertyOptional({ example: 12500.0, description: 'Part volume in mm³' })
  @IsOptional()
  @IsNumber()
  volume?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({ example: 'file-path-3d.stp' })
  @IsOptional()
  @IsString()
  file3dPath?: string;

  @ApiPropertyOptional({
    example: 'file-path-original.stp',
    description:
      'Original STEP/IGES path before STL conversion — used by reanalyze for full OCC topology',
  })
  @IsOptional()
  @IsString()
  fileStepPath?: string;

  @ApiPropertyOptional({
    description:
      'Where each instance of this part sits in its parent: 12 numbers per instance (rotation row by row, then translation in mm)',
    type: 'array',
    items: { type: 'array', items: { type: 'number' } },
  })
  @IsOptional()
  @IsArray()
  instancePlacements?: number[][];

  @ApiPropertyOptional({ example: 'file-path-2d.pdf' })
  @IsOptional()
  @IsString()
  file2dPath?: string;

  @ApiPropertyOptional({ example: 'file-path-drawing.dxf.gz' })
  @IsOptional()
  @IsString()
  fileDxfPath?: string;

  @ApiPropertyOptional({
    example: 'file-path-board-set.zip',
    description: 'The board set (Gerber layers, drill file, Pick Place) kept as one zip',
  })
  @IsOptional()
  @IsString()
  fileBoardPath?: string;

  @ApiPropertyOptional({
    example: 'material-uuid',
    description: 'Link to material from materials database',
  })
  @IsOptional()
  @IsUUID()
  materialId?: string;

  @ApiPropertyOptional({
    example: 'sheet_metal',
    enum: ['sheet_metal', 'turned', 'milled'],
    description: 'Override the auto-detected manufacturing family. Null = auto-detect.',
  })
  @IsOptional()
  @IsIn(['sheet_metal', 'turned', 'milled'])
  manufacturingFamilyOverride?: string | null;

  @ApiPropertyOptional({
    example: 'drawing',
    description:
      'Provenance of the material identification: cad | drawing | manual | estimate',
  })
  @IsOptional()
  @IsString()
  materialSource?: string;

  @ApiPropertyOptional({
    example: 0.75,
    description: 'Confidence score 0–1 for the material identification',
  })
  @IsOptional()
  @IsNumber()
  materialConfidence?: number;

  @ApiPropertyOptional({
    example: 2.0,
    description: 'Sheet metal material thickness in mm',
  })
  @IsOptional()
  @IsNumber()
  sheetThicknessMm?: number;

  @ApiPropertyOptional({
    example: 1250.0,
    description: 'Total laser/plasma cut perimeter in mm (sheet metal)',
  })
  @IsOptional()
  @IsNumber()
  cutLengthMm?: number;

  @ApiPropertyOptional({
    example: 8,
    description: 'Number of bends / form operations (sheet metal)',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_PART_FEATURE_COUNT)
  bendCount?: number;

  @ApiPropertyOptional({
    example: 6,
    description: 'Number of holes detected (sheet metal)',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_PART_FEATURE_COUNT)
  holeCount?: number;

  @ApiPropertyOptional({
    example: 9,
    description: 'Total laser pierce points (holes + slots + 1)',
  })
  @IsOptional()
  @IsNumber()
  pierceCount?: number;

  @ApiPropertyOptional({
    example: 45320.0,
    description: 'Flat pattern area in mm² (dominant sheet face)',
  })
  @IsOptional()
  @IsNumber()
  flatPatternAreaMm2?: number;

  @ApiPropertyOptional({
    description:
      'Manufacturing Feature Graph — family classification, individual feature instances, process recommendations',
  })
  @IsOptional()
  featureGraph?: object;

  @ApiPropertyOptional({
    example: 'sheet_metal',
    description:
      'Denormalised family; auto-populated from featureGraph by service if omitted',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  familyClassification?: string;

  @ApiPropertyOptional({
    example: 0.94,
    description:
      'Denormalised confidence; auto-populated from featureGraph by service if omitted',
  })
  @IsOptional()
  @IsNumber()
  familyConfidence?: number;

  @ApiPropertyOptional({
    example: 1.6,
    description: 'Surface finish Ra in µm — from drawing analysis',
  })
  @IsOptional()
  @IsNumber()
  surfaceFinishRa?: number;

  @ApiPropertyOptional({ example: 0.8 })
  @IsOptional()
  @IsNumber()
  surfaceFinishConfidence?: number;

  @ApiPropertyOptional({
    example: 'None',
    description: 'Heat treatment specification from drawing',
  })
  @IsOptional()
  @IsString()
  heatTreatment?: string;

  @ApiPropertyOptional({
    example: 'RAL9005 Powder Coat',
    description: 'Coating specification from drawing',
  })
  @IsOptional()
  @IsString()
  coating?: string;

  @ApiPropertyOptional({ example: 0.9 })
  @IsOptional()
  @IsNumber()
  coatingConfidence?: number;

  @ApiPropertyOptional({ example: 'medium', enum: ['simple', 'medium', 'complex'] })
  @IsOptional()
  @IsIn(['simple', 'medium', 'complex'])
  complexity?: string;

  @ApiPropertyOptional({
    example: 0.05,
    description: 'Tightest tolerance in mm from drawing',
  })
  @IsOptional()
  @IsNumber()
  tightestToleranceMm?: number;

  @ApiPropertyOptional({ example: 0.85 })
  @IsOptional()
  @IsNumber()
  toleranceConfidence?: number;

  @ApiPropertyOptional({
    description:
      'Full drawing intelligence JSON — threads, GD&T callouts, tolerances, revision, notes',
  })
  @IsOptional()
  drawingIntelligence?: Record<string, any>;

  @ApiPropertyOptional({
    description: 'Blank development solver config (persisted from Validation tab)',
  })
  @IsOptional()
  validationConfig?: Record<string, unknown> | null;
}

export class UpdateBOMItemDto extends PartialType(CreateBOMItemDto) {}

export class QueryBOMItemsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  bomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEnum(BOMItemType)
  itemType?: BOMItemType;

  @ApiPropertyOptional({
    description: "Words in the item's name, part number or description",
    maxLength: BOM_ITEM_SEARCH_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(BOM_ITEM_SEARCH_MAX)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(BOM_ITEM_PAGE_MAX)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_LIMIT_PICKER_MAX)
  limit?: number;
}

export class BOMItemSortOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ minimum: 0, maximum: BOM_ITEM_SORT_ORDER_MAX })
  @IsInt()
  @Min(0)
  @Max(BOM_ITEM_SORT_ORDER_MAX)
  sortOrder!: number;
}

export class ReorderBOMItemsDto {
  @ApiProperty({
    type: [BOMItemSortOrderDto],
    minItems: 1,
    maxItems: BOM_ITEM_REORDER_MAX,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BOM_ITEM_REORDER_MAX)
  @ArrayUnique((item: unknown) => (item as { id?: unknown } | null)?.id)
  @ValidateNested({ each: true })
  @Type(() => BOMItemSortOrderDto)
  items!: BOMItemSortOrderDto[];
}

export class UpdateBOMItemThumbnailDto {
  @ApiProperty({
    description: 'A data URL of a PNG, JPEG or WebP picture (base64)',
    maxLength: BOM_ITEM_THUMBNAIL_MAX,
  })
  @IsString()
  @MaxLength(BOM_ITEM_THUMBNAIL_MAX)
  @Matches(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, {
    message: 'thumbnailUrl must be a PNG, JPEG or WebP picture as a base64 data URL',
  })
  thumbnailUrl!: string;
}

export const SERVER_ONLY_FILE_PATH_FIELDS = [
  'file3dPath',
  'fileStepPath',
  'file2dPath',
  'fileDxfPath',
  'fileBoardPath',
] as const;

export function withoutClientFilePaths<T extends object>(dto: T): T {
  const copy = { ...dto } as Record<string, unknown>;
  for (const field of SERVER_ONLY_FILE_PATH_FIELDS) delete copy[field];
  return copy as T;
}
