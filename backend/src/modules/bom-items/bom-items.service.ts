import type { DbClient } from '../../common/db/postgrest-client';
import { assertFeatureGraphBounds } from './feature-graph-bounds';
import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
  InternalServerErrorException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { DatabaseService } from '../../common/database/database.service';
import { modelPreviewsChanged } from '../../common/model-preview-signal';
import { expandSearchTermSpellingVariants } from '../raw-materials/material-search-spelling';
import {
  materialFromName,
  materialStatedInName,
} from '../raw-materials/material-in-name';
import { rankableFromDbRow } from '../raw-materials/material-search-ranking';
import { BOMItemType, CreateBOMItemDto, UpdateBOMItemDto } from './dto/bom-items.dto';
import {
  BOM_ITEM_DTO_COLUMNS,
  BOMItemResponseDto,
  BOMItemListResponseDto,
} from './dto/bom-item-response.dto';

import {
  ExchangeRateService,
  organizationIdOf,
} from '../../common/exchange-rate/exchange-rate.service';
import { costDisplayOf } from './costing/shared/core/display-currency';
import { orIlikeContains, quoteFilterValue } from '../../common/db/postgrest-filter';

const BOM_ITEM_SEARCH_COLUMNS = ['name', 'part_number', 'description'];

export const IN_ANOTHER_MEMBERS_LOT =
  'This part is used in a production lot owned by another member; remove it from that lot first, or ask an organization admin to force the delete';

export const BOM_ITEM_IN_PRODUCTION_LOTS = 'BOM_ITEM_IN_PRODUCTION_LOTS';

export interface LotBlockers {
  visibleLotIds: string[];
  hiddenLotCount: number;
}

export function weightRecalcNeeds(
  dto: Pick<
    UpdateBOMItemDto,
    'weight' | 'materialGrade' | 'volume' | 'familyClassification'
  >,
): { grade: string; volumeMm3: number | undefined; family: string | null } | null {
  if (dto.weight !== undefined) return null;
  const grade = (dto.materialGrade ?? '').trim();
  const volumeSet = typeof dto.volume === 'number' && dto.volume > 0;
  if (!grade && !volumeSet) return null;
  return {
    grade,
    volumeMm3: volumeSet ? dto.volume : undefined,
    family: dto.familyClassification ?? null,
  };
}

const NAMED_MATERIAL_GROUP = 'Ferrous & Non-Ferrous';
const NAMED_MATERIAL_COLUMNS =
  'id, name, grade, material_group, material_description, astm_standard, din_standard, en_standard, jis_standard, shape, density, density_kg_m3, cost, cost_india, cost_usa, material_type';

export interface BomItemOutline {
  id: string;
  name: string;
  partNumber: string;
  itemType: string;
  materialGrade: string | null;
  annualVolume: number | null;
  scenarioOverrides: Record<string, unknown> | null;
  has3d: boolean;
  has2d: boolean;
}
@Injectable()
export class BOMItemsService {
  private readonly logger = new Logger(BOMItemsService.name);

  private static readonly FIELD_MAPPING: Record<string, string> = Object.freeze({
    bomId: 'bom_id',
    partNumber: 'part_number',
    itemType: 'item_type',
    parentItemId: 'parent_item_id',
    annualVolume: 'annual_volume',
    materialGrade: 'material_grade',
    makeBuy: 'make_buy',
    unitCost: 'unit_cost',
    sortOrder: 'sort_order',
    file3dPath: 'file_3d_path',
    fileStepPath: 'file_step_path',
    instancePlacements: 'instance_placements',
    file2dPath: 'file_2d_path',
    fileDxfPath: 'file_dxf_path',
    fileBoardPath: 'file_board_path',
    materialId: 'material_id',
    weight: 'weight',
    maxLength: 'max_length',
    maxWidth: 'max_width',
    maxHeight: 'max_height',
    surfaceArea: 'surface_area',
    volume: 'volume',
    manufacturingFamilyOverride: 'manufacturing_family_override',
    materialSource: 'material_source',
    materialConfidence: 'material_confidence',
    sheetThicknessMm: 'sheet_thickness_mm',
    cutLengthMm: 'cut_length_mm',
    bendCount: 'bend_count',
    holeCount: 'hole_count',
    pierceCount: 'pierce_count',
    flatPatternAreaMm2: 'flat_pattern_area_mm2',
    featureGraph: 'feature_graph',
    familyClassification: 'family_classification',
    familyConfidence: 'family_confidence',
    surfaceFinishRa: 'surface_finish_ra',
    surfaceFinishConfidence: 'surface_finish_confidence',
    heatTreatment: 'heat_treatment',
    coating: 'coating',
    coatingConfidence: 'coating_confidence',
    complexity: 'complexity',
    tightestToleranceMm: 'tightest_tolerance_mm',
    toleranceConfidence: 'tolerance_confidence',
    drawingIntelligence: 'drawing_intelligence',
    validationConfig: 'validation_config',
  });

  constructor(
    private readonly databaseService: DatabaseService,
    @Optional() private readonly exchangeRates?: ExchangeRateService,
  ) {}

  private transformDtoToDb(dto: Record<string, any>): Record<string, any> {
    const transformed: Record<string, any> = {};

    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) {
        const dbKey = BOMItemsService.FIELD_MAPPING[key] ?? key;
        transformed[dbKey] = value;
      }
    }

    if (
      (transformed.file_3d_path !== undefined ||
        transformed.file_step_path !== undefined) &&
      transformed.thumbnail_url === undefined
    ) {
      transformed.thumbnail_url = null;
    }

    assertFeatureGraphBounds(transformed.feature_graph);

    if (transformed.feature_graph && transformed.family_classification === undefined) {
      const cls = (transformed.feature_graph as any)?.classification;
      if (cls?.family) transformed.family_classification = cls.family;
      if (cls?.confidence != null) transformed.family_confidence = Number(cls.confidence);
    }

    return transformed;
  }

  async findAll(
    bomId?: string,
    search?: string,
    itemType?: string,
    page = 1,
    limit = 50,
    userId?: string,
    accessToken?: string,
  ): Promise<BOMItemListResponseDto> {
    this.logger.log('Fetching BOM items');

    const client = this.databaseService.getUserClient(accessToken);

    let query = client.from('bom_items').select(BOM_ITEM_DTO_COLUMNS, { count: 'exact' });
    if (bomId) query = query.eq('bom_id', bomId);
    if (search) query = query.or(orIlikeContains(BOM_ITEM_SEARCH_COLUMNS, search));
    if (itemType) query = query.eq('item_type', itemType);
    const offset = (page - 1) * limit;
    const paged = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1);
    let { data, count } = paged;
    if (paged.error) {
      if (paged.error.code !== 'PGRST103') {
        this.logger.error(`Error fetching BOM items: ${paged.error.message}`);
        throw new InternalServerErrorException(
          `Failed to fetch BOM items: ${paged.error.message}`,
        );
      }
      let countQuery = client
        .from('bom_items')
        .select('id', { count: 'exact', head: true });
      if (bomId) countQuery = countQuery.eq('bom_id', bomId);
      if (search)
        countQuery = countQuery.or(orIlikeContains(BOM_ITEM_SEARCH_COLUMNS, search));
      if (itemType) countQuery = countQuery.eq('item_type', itemType);
      const counted = await countQuery;
      if (counted.error)
        throw new InternalServerErrorException(
          `Failed to fetch BOM items: ${counted.error.message}`,
        );
      data = [];
      count = counted.count;
    }

    const rows = (data || []) as unknown as Array<{
      id: string;
      scenario_overrides?: Record<string, unknown> | null;
    }>;
    const computed = await this.inShownCurrency(
      client,
      accessToken ?? null,
      rows,
      await this.computedCosts(
        client,
        rows.map((row) => row.id),
      ),
    );
    const transformedItems = rows.map((row) => {
      const dto = BOMItemResponseDto.fromDatabase(row);
      const cost = computed.get(row.id);
      if (cost) {
        dto.computedCost = cost.amount;
        if (cost.currency) dto.computedCostCurrency = cost.currency;
      }
      return dto;
    });

    return {
      items: transformedItems,
      total: count || 0,
      page,
      limit,
    } as BOMItemListResponseDto;
  }

  private async inShownCurrency(
    client: DbClient,
    accessToken: string | null,
    rows: ReadonlyArray<{
      id: string;
      scenario_overrides?: Record<string, unknown> | null;
    }>,
    costs: Map<string, { amount: number; currency: string | null }>,
  ): Promise<Map<string, { amount: number; currency: string | null }>> {
    if (!this.exchangeRates || costs.size === 0) return costs;
    try {
      const ids = rows.filter((row) => costs.has(row.id)).map((row) => row.id);
      const organizations = new Map<string, string | null>();
      for (let start = 0; start < ids.length; start += 200) {
        const { data, error } = await client
          .from('bom_items')
          .select('id, organization_id')
          .in('id', ids.slice(start, start + 200));
        if (error) throw new Error(error.message);
        for (const row of data ?? []) organizations.set(row.id, organizationIdOf(row));
      }
      const snapshots = new Map<
        string | null,
        Promise<Awaited<ReturnType<ExchangeRateService['getSnapshot']>>>
      >();
      const ratesOf = (organizationId: string | null) => {
        let pending = snapshots.get(organizationId);
        if (!pending) {
          pending = this.exchangeRates!.getSnapshot(accessToken, organizationId);
          snapshots.set(organizationId, pending);
        }
        return pending;
      };
      const shown = new Map(costs);
      for (const row of rows) {
        const cost = costs.get(row.id);
        if (!cost?.currency) continue;
        const rates = await ratesOf(organizations.get(row.id) ?? null);
        const target = costDisplayOf(row.scenario_overrides, rates).currency;
        if (target === cost.currency) continue;
        const rate = rates.convertOptional(cost.currency, target);
        if (rate != null && Number.isFinite(rate) && rate > 0)
          shown.set(row.id, { amount: cost.amount * rate, currency: target });
      }
      return shown;
    } catch (error) {
      this.logger.warn(
        `BOM item costs shown as stored: ${error instanceof Error ? error.message : String(error)}`,
      );
      return costs;
    }
  }

  private async computedCosts(
    client: DbClient,
    itemIds: string[],
  ): Promise<Map<string, { amount: number; currency: string | null }>> {
    const costs = new Map<string, { amount: number; currency: string | null }>();
    for (let start = 0; start < itemIds.length; start += 200) {
      const { data, error } = await client
        .from('bom_item_costs')
        .select('bom_item_id, total_cost, currency_code, currency_integrity')
        .in('bom_item_id', itemIds.slice(start, start + 200));
      if (error) {
        this.logger.warn(`BOM item costs not read: ${error.message}`);
        break;
      }
      for (const row of data ?? []) {
        if (row.currency_integrity !== 'consistent') continue;
        costs.set(row.bom_item_id, {
          amount: Number(row.total_cost),
          currency: row.currency_code ?? null,
        });
      }
    }
    return costs;
  }

  async outlineOfBom(
    bomId: string,
    accessToken: string,
    limit: number,
  ): Promise<BomItemOutline[]> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .select(
        'id, name, part_number, item_type, material_grade, annual_volume, scenario_overrides, file_3d_path, file_2d_path',
      )
      .eq('bom_id', bomId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit);
    if (error)
      throw new InternalServerErrorException(
        `Failed to fetch the BOM's items: ${error.message}`,
      );
    const rows = data as unknown as {
      id: string;
      name: string | null;
      part_number: string | null;
      item_type: string | null;
      material_grade: string | null;
      annual_volume: number | string | null;
      scenario_overrides: Record<string, unknown> | null;
      file_3d_path: string | null;
      file_2d_path: string | null;
    }[];
    return rows.map((row) => ({
      id: row.id,
      name: row.name ?? '',
      partNumber: row.part_number ?? '',
      itemType: row.item_type ?? '',
      materialGrade: row.material_grade?.trim() ? row.material_grade : null,
      annualVolume:
        row.annual_volume != null && Number.isFinite(Number(row.annual_volume))
          ? Number(row.annual_volume)
          : null,
      scenarioOverrides: row.scenario_overrides,
      has3d: Boolean(row.file_3d_path),
      has2d: Boolean(row.file_2d_path),
    }));
  }

  async findOne(
    id: string,
    userId?: string,
    accessToken?: string,
  ): Promise<BOMItemResponseDto> {
    this.logger.log(`Fetching BOM item with ID: ${id}`);

    const client = this.databaseService.getUserClient(accessToken);

    const { data, error } = await client
      .from('bom_items')
      .select(BOM_ITEM_DTO_COLUMNS)
      .eq('id', id)
      .limit(1);

    if (error) {
      this.logger.error(`Error fetching BOM item: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to fetch BOM item: ${error.message}`,
      );
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      throw new NotFoundException(`BOM item with ID ${id} not found`);
    }

    return BOMItemResponseDto.fromDatabase(row);
  }

  async findChildren(
    parentId: string,
    accessToken?: string,
  ): Promise<BOMItemResponseDto[]> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .select(BOM_ITEM_DTO_COLUMNS)
      .eq('parent_item_id', parentId)
      .neq('item_type', BOMItemType.SPECIFICATION)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (error)
      throw new InternalServerErrorException(
        `Failed to fetch the children of BOM item ${parentId}: ${error.message}`,
      );
    return (data ?? []).map((row) => BOMItemResponseDto.fromDatabase(row));
  }

  async organizationOfItem(
    id: string,
    accessToken?: string | null,
  ): Promise<string | null> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken ?? undefined)
      .from('bom_items')
      .select('organization_id')
      .eq('id', id)
      .maybeSingle();
    if (error)
      throw new InternalServerErrorException(
        `Failed to read the BOM item's organization: ${error.message}`,
      );
    if (!data) throw new NotFoundException(`BOM item with ID ${id} not found`);
    return organizationIdOf(data);
  }

  async create(
    createBOMItemDto: CreateBOMItemDto,
    userId?: string,
    accessToken?: string,
    organizationId?: string,
  ): Promise<BOMItemResponseDto> {
    this.logger.log(
      `Creating BOM item: ${createBOMItemDto.partNumber}`,
      'BOMItemsService',
    );
    const client = this.databaseService.getUserClient(accessToken);
    await this.bomOfNewItem(client, createBOMItemDto.bomId);
    return this.insertItem(client, createBOMItemDto, userId, organizationId);
  }

  private async bomOfNewItem(client: DbClient, bomId: string): Promise<void> {
    const { data, error } = await client
      .from('boms')
      .select('id')
      .eq('id', bomId)
      .maybeSingle();
    if (error)
      throw new InternalServerErrorException(
        `Failed to read the BOM of the new item: ${error.message}`,
      );
    if (!data) throw new NotFoundException(`BOM with ID ${bomId} not found`);
  }

  private async insertItem(
    client: DbClient,
    createBOMItemDto: CreateBOMItemDto,
    userId?: string,
    organizationId?: string | null,
  ): Promise<BOMItemResponseDto> {
    const dbData = this.transformDtoToDb(createBOMItemDto);

    const { data, error } = await client
      .from('bom_items')
      .insert({
        ...dbData,
        user_id: userId,
        organization_id: organizationId ?? null,
      })
      .select('*')
      .limit(1);

    if (error) {
      this.logger.error(`Error creating BOM item: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to create BOM item: ${error.message}`,
      );
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row)
      throw new InternalServerErrorException(
        'Failed to create BOM item: no row returned',
      );
    if (dbData.file_3d_path) modelPreviewsChanged();
    return BOMItemResponseDto.fromDatabase(row);
  }

  async createForUpload(
    dto: CreateBOMItemDto,
    userId: string,
    organizationId: string | null,
  ): Promise<BOMItemResponseDto> {
    const client = this.databaseService.getPrivilegedClient(
      'cad-upload runner: create BOM items for a checked upload',
    );
    return this.insertItem(
      client,
      await this.withNamedMaterial(client, dto, organizationId),
      userId,
      organizationId,
    );
  }

  private async withNamedMaterial(
    client: DbClient,
    dto: CreateBOMItemDto,
    organizationId: string | null,
  ): Promise<CreateBOMItemDto> {
    if (
      dto.materialGrade ||
      dto.itemType !== BOMItemType.CHILD_PART ||
      !materialStatedInName(dto.name)
    )
      return dto;
    const byGroup = client
      .from('raw_materials')
      .select(NAMED_MATERIAL_COLUMNS)
      .eq('material_group', NAMED_MATERIAL_GROUP);
    const { data, error } = await (organizationId
      ? byGroup.or(
          `organization_id.is.null,organization_id.eq.${quoteFilterValue(organizationId)}`,
        )
      : byGroup.is('organization_id', null));
    if (error) {
      this.logger.warn(
        `The material stated in the name of "${dto.name}" was not looked up: ${error.message}`,
      );
      return dto;
    }
    const metals = (data as Record<string, unknown>[]).map((row) => ({
      ...rankableFromDbRow(row),
      materialType: (row.material_type as string | null) ?? null,
    }));
    const found = materialFromName(dto.name, metals);
    return found?.material.materialGrade
      ? Object.assign(new CreateBOMItemDto(), dto, {
          materialGrade: found.material.materialGrade,
          materialSource: 'cad',
        })
      : dto;
  }

  async setFile3dPathForUpload(itemId: string, file3dPath: string): Promise<void> {
    await this.patchForUpload(
      itemId,
      { file_3d_path: file3dPath, thumbnail_url: null },
      'the 3D file',
    );
    modelPreviewsChanged();
  }

  async setFile2dPathForUpload(
    itemId: string,
    file2dPath: string,
    drawingIntelligence?: Record<string, unknown>,
  ): Promise<void> {
    await this.patchForUpload(
      itemId,
      {
        file_2d_path: file2dPath,
        ...(drawingIntelligence ? { drawing_intelligence: drawingIntelligence } : {}),
      },
      'the drawing',
    );
  }

  private async patchForUpload(
    itemId: string,
    patch: Record<string, unknown>,
    what: string,
  ): Promise<void> {
    const { error } = await this.databaseService
      .getPrivilegedClient(
        'cad-upload runner: attach an uploaded file (its model, its drawing) to its item',
      )
      .from('bom_items')
      .update(patch)
      .eq('id', itemId);
    if (error)
      throw new InternalServerErrorException(
        `Failed to attach ${what}: ${error.message}`,
      );
  }

  async deleteItemsForUpload(itemIds: string[]): Promise<string[]> {
    const client = this.databaseService.getPrivilegedClient(
      'cad-upload runner: remove the items of a failed or retried upload',
    );
    const { data } = await client
      .from('bom_items')
      .select('file_3d_path, file_step_path, file_2d_path')
      .in('id', itemIds);
    const paths = (data ?? [])
      .flatMap(
        (row: {
          file_3d_path: string | null;
          file_step_path: string | null;
          file_2d_path: string | null;
        }) => [row.file_3d_path, row.file_step_path, row.file_2d_path],
      )
      .filter((p): p is string => !!p);
    for (const id of [...itemIds].reverse()) {
      const { error } = await client.from('bom_items').delete().eq('id', id);
      if (error)
        this.logger.warn(
          `Could not remove BOM item ${id} of an upload: ${error.message}`,
        );
    }
    return paths;
  }

  private async assertNoParentLoop(
    client: ReturnType<DatabaseService['getUserClient']>,
    id: string,
    parentItemId: string,
  ): Promise<void> {
    let current: string | null = parentItemId;
    for (let depth = 0; current && depth < 200; depth++) {
      if (current === id)
        throw new BadRequestException(
          'A BOM item cannot be placed below itself or below one of its own sub-items.',
        );
      const result: { data: { parent_item_id?: string | null } | null } = await client
        .from('bom_items')
        .select('parent_item_id')
        .eq('id', current)
        .maybeSingle();
      current = result.data?.parent_item_id ?? null;
    }
  }

  async update(
    id: string,
    updateBOMItemDto: UpdateBOMItemDto,
    userId?: string,
    accessToken?: string,
  ): Promise<BOMItemResponseDto> {
    this.logger.log(`Updating BOM item with ID: ${id}`);

    const client = this.databaseService.getUserClient(accessToken);

    const dbData = this.transformDtoToDb(updateBOMItemDto);

    if (updateBOMItemDto.parentItemId)
      await this.assertNoParentLoop(client, id, updateBOMItemDto.parentItemId);

    const needs = weightRecalcNeeds(updateBOMItemDto);
    if (needs) {
      let { volumeMm3, grade } = needs;
      if (volumeMm3 == null || !grade) {
        const { data: existing } = await client
          .from('bom_items')
          .select('volume, material_grade')
          .eq('id', id)
          .maybeSingle();
        volumeMm3 ??= (existing?.volume as number | null) ?? undefined;
        grade ||= ((existing?.material_grade as string | null) ?? '').trim();
      }
      if (grade && volumeMm3 != null && volumeMm3 > 0) {
        const { density_g_cm3 } = await this.materialDensity(grade, accessToken ?? '');
        const densityKgM3 = density_g_cm3 == null ? null : density_g_cm3 * 1000;
        if (densityKgM3 != null && densityKgM3 > 0) {
          dbData.weight = Math.round((volumeMm3 / 1e9) * densityKgM3 * 1000) / 1000;
        }
      }
    }

    const { data, error } = await client
      .from('bom_items')
      .update({
        ...dbData,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .limit(1);

    if (error) {
      this.logger.error(`Error updating BOM item: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to update BOM item: ${error.message}`,
      );
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      throw new NotFoundException(`BOM item with ID ${id} not found`);
    }
    if (dbData.file_3d_path) modelPreviewsChanged();

    return BOMItemResponseDto.fromDatabase(row);
  }

  async updateThumbnailUrl(
    id: string,
    thumbnailUrl: string,
    accessToken?: string,
  ): Promise<{ ok: true }> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .update({ thumbnail_url: thumbnailUrl, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id');
    if (error) {
      this.logger.error(`BOM item ${id}: could not save its thumbnail: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to save the thumbnail: ${error.message}`,
      );
    }
    if (!(data as unknown[] | null)?.length)
      throw new NotFoundException(`BOM item with ID ${id} not found`);
    return { ok: true };
  }

  async patchScenarioOverrides(
    id: string,
    patch: Record<string, unknown>,
    accessToken?: string,
  ): Promise<BOMItemResponseDto> {
    const client = this.databaseService.getUserClient(accessToken);

    const { data: row, error } = await client
      .rpc('merge_scenario_overrides', { p_id: id, p_patch: patch })
      .single();

    if (error) {
      if (error.message?.includes('not found')) {
        throw new NotFoundException(`BOM item with ID ${id} not found`);
      }
      this.logger.error(`Error merging scenario overrides for ${id}: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to update scenario overrides: ${error.message}`,
      );
    }
    if (!row) {
      throw new NotFoundException(`BOM item with ID ${id} not found`);
    }

    return BOMItemResponseDto.fromDatabase(row);
  }

  async updateSortOrder(
    items: readonly { id: string; sortOrder: number }[],
    _userId?: string,
    accessToken?: string,
  ): Promise<{ updated: number }> {
    const reply = await this.databaseService
      .getUserClient(accessToken)
      .rpc('reorder_bom_items', {
        p_items: items.map((item) => ({ id: item.id, sort_order: item.sortOrder })),
      });
    const error = reply.error;
    if (error) {
      if (error.code === 'P0002')
        throw new NotFoundException(
          'One or more of the BOM items were not found: no order was changed.',
        );
      if (error.code === '22023') throw new BadRequestException(error.message);
      if (error.code === '42501')
        throw new ForbiddenException(
          'Insufficient permissions to reorder these BOM items',
        );
      this.logger.error(`Could not reorder ${items.length} BOM items: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to reorder the BOM items: ${error.message}`,
      );
    }
    return { updated: Number(reply.data as unknown) };
  }

  async findFilePath(
    id: string,
    fileType: '2d' | '3d',
    accessToken?: string,
  ): Promise<string | null> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .select('file_2d_path, file_3d_path')
      .eq('id', id)
      .limit(1);
    if (error) {
      this.logger.error(`Error fetching BOM item file paths: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to fetch BOM item: ${error.message}`,
      );
    }
    const row = (
      data as { file_2d_path: string | null; file_3d_path: string | null }[] | null
    )?.[0];
    if (!row) {
      throw new NotFoundException(`BOM item with ID ${id} not found`);
    }
    return (fileType === '2d' ? row.file_2d_path : row.file_3d_path) ?? null;
  }

  async findShownModel(
    id: string,
    accessToken?: string,
  ): Promise<{ file3dPath: string | null; organizationId: string | null }> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .select('file_3d_path, organization_id')
      .eq('id', id)
      .limit(1);
    if (error) {
      this.logger.error(`Error fetching BOM item model: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to fetch BOM item: ${error.message}`,
      );
    }
    const row = (
      data as { file_3d_path: string | null; organization_id: string | null }[] | null
    )?.[0];
    if (!row) throw new NotFoundException(`BOM item with ID ${id} not found`);
    return { file3dPath: row.file_3d_path, organizationId: row.organization_id };
  }

  async findModelViews(
    ids: string[],
    accessToken?: string,
  ): Promise<
    {
      id: string;
      file3dPath: string | null;
      fileStepPath: string | null;
      thumbnailUrl: string | null;
    }[]
  > {
    if (ids.length === 0) return [];
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('bom_items')
      .select('id, file_3d_path, file_step_path, thumbnail_url')
      .in('id', ids);
    if (error) {
      this.logger.error(`Error fetching BOM item model views: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to fetch BOM items: ${error.message}`,
      );
    }
    return (
      (data ?? []) as {
        id: string;
        file_3d_path: string | null;
        file_step_path: string | null;
        thumbnail_url: string | null;
      }[]
    ).map((row) => ({
      id: row.id,
      file3dPath: row.file_3d_path,
      fileStepPath: row.file_step_path,
      thumbnailUrl: row.thumbnail_url,
    }));
  }

  async remove(id: string, _userId?: string, accessToken?: string): Promise<void> {
    this.logger.log(`Removing BOM item with ID: ${id}`);
    const client = this.databaseService.getUserClient(accessToken);
    const fail = (what: string, error: { message: string }): never => {
      this.logger.error(`BOM item ${id}: ${what}: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to delete BOM item: ${what}: ${error.message}`,
      );
    };

    const { data: items, error: fetchError } = await client
      .from('bom_items')
      .select('id, part_number')
      .eq('id', id)
      .limit(1);
    if (fetchError) fail('could not read the item', fetchError);
    const item = (items as Array<{ id: string; part_number: string | null }> | null)?.[0];
    if (!item) throw new NotFoundException(`BOM item with ID ${id} not found`);

    const blockers = await this.lotBlockers(client, id, fail);
    if (blockers.hiddenLotCount > 0) throw this.inProductionLots(blockers);

    if (blockers.visibleLotIds.length > 0) {
      const { error } = await client
        .from('production_lot_materials')
        .delete()
        .eq('bom_item_id', id);
      if (error) fail('could not remove production lot materials', error);
    }

    const { error: childError } = await client
      .from('bom_items')
      .update({ parent_item_id: null })
      .eq('parent_item_id', id);
    if (childError) fail('could not detach child items', childError);

    const { error: deleteError } = await client.from('bom_items').delete().eq('id', id);
    if (deleteError) {
      if (deleteError.code === '23503') {
        if (deleteError.message.includes('production_lot_materials'))
          throw this.inProductionLots(await this.lotBlockers(client, id, fail));
        throw new ConflictException(
          `Cannot delete BOM item "${item.part_number || id}": it is referenced by other data. Remove those references first.`,
        );
      }
      if (deleteError.code === '42501')
        throw new ForbiddenException('Insufficient permissions to delete this BOM item');
      fail('could not delete the item', deleteError);
    }
    this.logger.log(`Deleted BOM item "${item.part_number || id}"`);
  }

  async forceRemove(
    id: string,
    accessToken: string,
  ): Promise<{ lotMaterials: number; lots: number }> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .rpc('delete_bom_item_cascade', { p_item_id: id });
    if (error) {
      if (error.code === 'P0002')
        throw new NotFoundException(`BOM item with ID ${id} not found`);
      if (error.code === '42501')
        throw new ForbiddenException(
          "Only an admin of the item's organization can force its delete.",
        );
      this.logger.error(`BOM item ${id}: forced delete failed: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to delete BOM item: ${error.message}`,
      );
    }
    return data as { lotMaterials: number; lots: number };
  }

  private async lotBlockers(
    client: ReturnType<DatabaseService['getUserClient']>,
    id: string,
    fail: (what: string, error: { message: string }) => never,
  ): Promise<LotBlockers> {
    const { data: visible, error: visibleError } = await client
      .from('production_lot_materials')
      .select('production_lot_id')
      .eq('bom_item_id', id);
    if (visibleError) fail('could not check production lot materials', visibleError);
    const { data: all, error: allError } = await this.databaseService
      .getPrivilegedClient(
        "bom-item delete: which production lots use a BOM item the caller can see, to refuse when another member's lot uses it (read only)",
      )
      .from('production_lot_materials')
      .select('production_lot_id')
      .eq('bom_item_id', id);
    if (allError || !all)
      fail(
        'could not check production lot materials',
        allError ?? { message: 'no rows returned' },
      );
    const lotsOf = (rows: unknown) =>
      new Set(
        ((rows ?? []) as Array<{ production_lot_id: string }>).map(
          (r) => r.production_lot_id,
        ),
      );
    const visibleLots = lotsOf(visible);
    const hiddenLotCount = [...lotsOf(all)].filter((lot) => !visibleLots.has(lot)).length;
    return { visibleLotIds: [...visibleLots].sort(), hiddenLotCount };
  }

  private inProductionLots(blockers: LotBlockers): ConflictException {
    return new ConflictException({
      code: BOM_ITEM_IN_PRODUCTION_LOTS,
      message: IN_ANOTHER_MEMBERS_LOT,
      details: blockers,
    });
  }

  async materialDensity(
    grade: string,
    accessToken: string,
  ): Promise<{
    density_g_cm3: number | null;
    material_name: string | null;
    material_grade: string | null;
  }> {
    const none = { density_g_cm3: null, material_name: null, material_grade: null };
    const g = grade.trim();
    if (!g) return none;
    const client = this.databaseService.getPrivilegedClient(
      'reference-data: material_density_lookup, global shared',
    );
    const variants = expandSearchTermSpellingVariants(g);
    const orClause = (columns: string[], wildcard: boolean) =>
      variants
        .flatMap((v) => {
          const pattern = wildcard ? `%${v}%` : v;
          return columns.map((col) => `${col}.ilike.${quoteFilterValue(pattern)}`);
        })
        .join(',');

    let { data } = await client
      .from('material_density_lookup')
      .select('material_name, material_grade, density_g_cm3')
      .or(orClause(['material_grade'], false))
      .limit(1)
      .maybeSingle();
    if (!data) {
      ({ data } = await client
        .from('material_density_lookup')
        .select('material_name, material_grade, density_g_cm3')
        .or(orClause(['material_grade', 'material_name'], true))
        .limit(1)
        .maybeSingle());
    }

    if (!data) {
      const rm = await this.databaseService
        .getUserClient(accessToken)
        .from('raw_materials')
        .select('grade, name, density')
        .or(orClause(['name', 'grade'], true))
        .not('density', 'is', null)
        .limit(1)
        .maybeSingle();
      if (rm.data) {
        const d = parseFloat(rm.data.density);
        if (isFinite(d) && d >= 0.5 && d <= 22) {
          return {
            density_g_cm3: d,
            material_name: rm.data.grade,
            material_grade: rm.data.name,
          };
        }
      }
    }

    if (!data) return none;
    return {
      density_g_cm3: parseFloat(data.density_g_cm3),
      material_name: data.material_name,
      material_grade: data.material_grade,
    };
  }

  async getBOMIdForItem(
    itemId: string,
    userId?: string,
    accessToken?: string,
  ): Promise<string> {
    this.logger.log(`Getting BOM ID for item: ${itemId}`);

    const client = this.databaseService.getUserClient(accessToken);

    const { data, error } = await client
      .from('bom_items')
      .select('bom_id')
      .eq('id', itemId)
      .single();

    if (error) {
      this.logger.error(`Error fetching BOM ID for item: ${error.message}`);
      throw new InternalServerErrorException(`Failed to fetch BOM ID: ${error.message}`);
    }

    if (!data) {
      throw new NotFoundException(`BOM item with ID ${itemId} not found`);
    }

    return data.bom_id;
  }

  async getProjectIdForBOM(
    bomId: string,
    userId?: string,
    accessToken?: string,
  ): Promise<string> {
    const client = this.databaseService.getUserClient(accessToken);

    const { data, error } = await client
      .from('boms')
      .select('project_id')
      .eq('id', bomId)
      .single();

    if (error) {
      this.logger.error(`Error fetching project ID for BOM: ${error.message}`);
      throw new InternalServerErrorException(
        `Failed to fetch project ID: ${error.message}`,
      );
    }

    if (!data) {
      throw new NotFoundException(`BOM with ID ${bomId} not found`);
    }

    return data.project_id;
  }
}
