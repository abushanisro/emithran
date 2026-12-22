import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Logger } from '../../common/logger/logger.service';
import { readAllRows } from '../../common/database/read-all-rows';
import { DatabaseService } from '../../common/database/database.service';
import { CreateRawMaterialDto, QueryRawMaterialsDto } from './dto/raw-materials.dto';
import {
  RawMaterialResponseDto,
  RawMaterialListResponseDto,
} from './dto/raw-material-response.dto';
import { shapeRankForFamily } from './constants/material-shape-ranking';

import {
  MATERIAL_SEARCH_SPELLING_VARIANTS,
  expandSearchTermSpellingVariants,
} from './material-search-spelling';
import { orderByRelevance, rankableFromDbRow } from './material-search-ranking';
import {
  designationUnits,
  matchStatedMaterial,
  type StatedMaterialMatch,
} from './stated-material';
import {
  MOLDING_PROCESS_GROUPS,
  moldingCostableFilter,
  moldingFeedstockFilter,
} from './material-moldability';
import { ilikeContains } from '../../common/db/postgrest-filter';

export { MATERIAL_SEARCH_SPELLING_VARIANTS, expandSearchTermSpellingVariants };

export function buildMaterialSearchOrClause(searchTerm: string): string {
  const variants = expandSearchTermSpellingVariants(searchTerm);
  const clauses = variants.flatMap((v) => {
    const pattern = ilikeContains(v);
    return [
      `grade.ilike.${pattern}`,
      `material_group.ilike.${pattern}`,
      `name.ilike.${pattern}`,
    ];
  });
  return clauses.join(',');
}

@Injectable()
export class RawMaterialsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
  ) {}

  async getStockPrices(
    accessToken: string,
    location?: string,
  ): Promise<
    Array<{
      referenceMaterial: string;
      rawMaterialName: string | null;
      stockForm: string;
      location: string;
      pricePerKg: number;
      currencyCode: string;
      source: string;
    }>
  > {
    let q = this.databaseService
      .getClient(accessToken)
      .from('material_stock_prices')
      .select(
        'reference_material, raw_material_name, stock_form, location, price_per_kg, currency_code, source',
      )
      .order('reference_material')
      .order('stock_form');
    if (location) q = q.eq('location', location);
    const { data, error } = await q;
    if (error) {
      this.logger.error(
        `Error fetching material stock prices: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        'Material stock prices are not available (migration 833).',
      );
    }
    return (data ?? []).map((r: any) => ({
      referenceMaterial: r.reference_material,
      rawMaterialName: r.raw_material_name,
      stockForm: r.stock_form,
      location: r.location,
      pricePerKg: Number(r.price_per_kg),
      currencyCode: r.currency_code,
      source: r.source,
    }));
  }

  async getAliases(
    accessToken?: string,
  ): Promise<Array<{ aliasNormalized: string; rawMaterialId: string }>> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('material_aliases')
      .select('alias_normalized, raw_material_id');
    if (error) {
      this.logger.error(
        `Error fetching material aliases: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to fetch material aliases: ${error.message}`,
      );
    }
    return (data || []).map((r) => ({
      aliasNormalized: r.alias_normalized,
      rawMaterialId: r.raw_material_id,
    }));
  }

  private async resolveAliasId(
    searchTerm: string,
    accessToken?: string,
  ): Promise<string | null> {
    const normalized = searchTerm.toUpperCase().replace(/[\s-]/g, '');
    if (!normalized) return null;
    const { data } = await this.databaseService
      .getUserClient(accessToken)
      .from('material_aliases')
      .select('raw_material_id')
      .eq('alias_normalized', normalized)
      .maybeSingle();
    return data?.raw_material_id ?? null;
  }

  async findAll(
    query: QueryRawMaterialsDto,
    userId?: string,
    accessToken?: string,
  ): Promise<RawMaterialListResponseDto> {
    this.logger.log('Fetching all raw materials', 'RawMaterialsService');

    let queryBuilder = this.databaseService
      .getUserClient(accessToken)
      .from('raw_materials')
      .select('*', { count: 'exact' });

    if (query.materialGroup) {
      queryBuilder = queryBuilder.eq('material_group', query.materialGroup);
    }
    if (query.materialClass) {
      queryBuilder = queryBuilder.eq('material_class', query.materialClass);
    }
    let processMaterialGroups: string[] | undefined;
    if (query.processGroup) {
      processMaterialGroups = await this.materialGroupsForProcess(
        query.processGroup,
        accessToken,
      );
      if (processMaterialGroups.length > 0)
        queryBuilder = queryBuilder.in('material_group', processMaterialGroups);
      if (MOLDING_PROCESS_GROUPS.has(query.processGroup))
        queryBuilder = queryBuilder
          .or(moldingFeedstockFilter())
          .or(moldingCostableFilter());
    }

    if (query.material) {
      queryBuilder = queryBuilder.eq('grade', query.material);
    }

    let aliasId: string | null = null;
    if (query.search) {
      aliasId = await this.resolveAliasId(query.search, accessToken);
      if (aliasId) {
        queryBuilder = queryBuilder.eq('id', aliasId);
      } else {
        queryBuilder = queryBuilder.or(buildMaterialSearchOrClause(query.search));
      }
    }

    const SORT_COLUMN: Record<string, string> = {
      material: 'grade',
      material_grade: 'name',
    };
    const sortBy = SORT_COLUMN[query.sortBy || 'material'] ?? query.sortBy ?? 'grade';
    const sortOrder = query.sortOrder || 'asc';
    queryBuilder = queryBuilder.order(sortBy, { ascending: sortOrder === 'asc' });

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(1000, Math.max(1, query.limit ?? 100));
    const offset = (page - 1) * limit;
    queryBuilder = query.search
      ? queryBuilder.limit(1000)
      : queryBuilder.range(offset, offset + limit - 1);

    const { data, error, count } = await queryBuilder;

    if (error) {
      this.logger.error(
        `Error fetching raw materials: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to fetch raw materials: ${error.message}`,
      );
    }

    const rows = data || [];

    if (query.search && !query.sortBy) {
      const ordered = orderByRelevance(query.search, rows, rankableFromDbRow, {
        aliasRowIds: aliasId ? new Set([aliasId]) : undefined,
      });
      const items = ordered.map(({ item, tier, reason, isBest }) => ({
        ...RawMaterialResponseDto.fromDatabase(item),
        matchTier: tier,
        matchReason: reason,
        matchIsBest: isBest,
      }));
      return {
        items: await this.withStockCoverage(
          items.slice(offset, offset + limit),
          accessToken,
          query.stockLocation,
        ),
        total: count || 0,
        ...(processMaterialGroups ? { processMaterialGroups } : {}),
      };
    }

    const items = rows.map((row) => RawMaterialResponseDto.fromDatabase(row));

    return {
      items: await this.withStockCoverage(items, accessToken, query.stockLocation),
      total: count || 0,
      ...(processMaterialGroups ? { processMaterialGroups } : {}),
    };
  }

  async matchStated(
    stated: string,
    processGroup: string,
    userId?: string,
    accessToken?: string,
  ): Promise<StatedMaterialMatch<RawMaterialResponseDto>> {
    const text = stated.trim().slice(0, 200);
    const ofProcess = (
      await this.findAll(
        { processGroup, limit: 1000 } as QueryRawMaterialsDto,
        userId,
        accessToken,
      )
    ).items;
    const aliases = await Promise.all(
      [text, ...designationUnits(text)].map((term) =>
        this.resolveAliasId(term, accessToken),
      ),
    );
    const aliasRowIds = new Set(aliases.filter((id): id is string => !!id));
    const here = matchStatedMaterial(text, ofProcess, [], aliasRowIds);
    if (here.found === 'in_process') return here;
    const all: RawMaterialResponseDto[] = [];
    for (let page = 1; ; page++) {
      const got = await this.findAll(
        { limit: 1000, page } as QueryRawMaterialsDto,
        userId,
        accessToken,
      );
      all.push(...got.items);
      if (got.items.length === 0 || all.length >= got.total) break;
    }
    const mine = new Set(ofProcess.map((m) => m.id));
    return matchStatedMaterial(
      text,
      ofProcess,
      all.filter((m) => !mine.has(m.id)),
      aliasRowIds,
    );
  }

  async processMaterialGroups(
    accessToken?: string,
  ): Promise<Array<{ processGroup: string; materialGroup: string }>> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('process_material_groups')
      .select('process_group, material_group')
      .order('process_group');
    if (error)
      throw new InternalServerErrorException(
        `Failed to read process material groups: ${error.message}`,
      );
    return (data ?? []).map((r: { process_group: string; material_group: string }) => ({
      processGroup: r.process_group,
      materialGroup: r.material_group,
    }));
  }

  private async materialGroupsForProcess(
    processGroup: string,
    accessToken?: string,
  ): Promise<string[]> {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('process_material_groups')
      .select('material_group')
      .eq('process_group', processGroup);
    if (error)
      throw new InternalServerErrorException(
        `Failed to read process material groups: ${error.message}`,
      );
    return (data ?? []).map((r: { material_group: string }) => r.material_group);
  }

  private async withStockCoverage<
    T extends { materialGrade?: string; material: string; stockFormsPriced?: number },
  >(items: T[], accessToken?: string, location: 'USA' | 'India' = 'USA'): Promise<T[]> {
    const keys = [...new Set(items.map((i) => i.materialGrade || i.material))];
    if (keys.length === 0) return items;
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .rpc('material_stock_coverage', { p_keys: keys, p_location: location });
    if (error)
      throw new InternalServerErrorException(
        `Failed to read stock coverage: ${error.message}`,
      );
    const counts = new Map(
      (data ?? []).map((r: { reference_material: string; priced_forms: number }) => [
        r.reference_material,
        r.priced_forms,
      ]),
    );
    return items.map((i) => ({
      ...i,
      stockFormsPriced: counts.get(i.materialGrade || i.material) ?? 0,
    }));
  }

  async materialClassesFor(
    names: readonly string[],
    accessToken?: string,
  ): Promise<Record<string, string | null>> {
    const wanted = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
    const out: Record<string, string | null> = Object.fromEntries(
      wanted.map((n) => [n, null]),
    );
    if (wanted.length === 0) return out;
    const client = this.databaseService.getUserClient(accessToken);
    const classesOf = new Map<string, Set<string | null>>();
    for (const column of ['grade', 'name'] as const) {
      const { data, error } = await readAllRows<{
        grade: string | null;
        name: string | null;
        material_class: string | null;
      }>((from, to) =>
        client
          .from('raw_materials')
          .select('grade, name, material_class')
          .in(column, wanted)
          .order('id')
          .range(from, to),
      );
      if (error)
        throw new InternalServerErrorException(
          `Failed to read material classes: ${error.message}`,
        );
      for (const row of data) {
        const key = row[column];
        if (!key) continue;
        if (!classesOf.has(key)) classesOf.set(key, new Set());
        classesOf.get(key)?.add(row.material_class);
      }
    }
    for (const [key, classes] of classesOf)
      out[key] = classes.size === 1 ? ([...classes][0] ?? null) : null;
    return out;
  }

  async getFilterOptions(
    userId?: string,
    accessToken?: string,
  ): Promise<{
    materialGroups: string[];
    materialClasses: string[];
    materialTypes: string[];
    countries: string[];
    grades: string[];
  }> {
    this.logger.log('Fetching filter options', 'RawMaterialsService');

    const { data, error } = await readAllRows<{
      material_group: string | null;
      material_class: string | null;
      grade: string | null;
      name: string | null;
    }>((from, to) =>
      this.databaseService
        .getUserClient(accessToken)
        .from('raw_materials')
        .select('material_group, material_class, grade, name')
        .order('id', { ascending: true })
        .range(from, to),
    );

    if (error) {
      this.logger.error(
        `Error fetching filter options: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to fetch filter options: ${error.message}`,
      );
    }

    const distinct = (values: (string | null)[]): string[] =>
      [...new Set(values.filter((v): v is string => !!v))].sort();
    const materialGroups = distinct(data.map((m) => m.material_group));
    const materialClasses = distinct(data.map((m) => m.material_class));
    const materialTypes = distinct(data.map((m) => m.grade));
    const grades = distinct(data.map((m) => m.name));

    return {
      materialGroups,
      materialClasses,
      materialTypes,
      countries: [],
      grades,
    };
  }

  async getProperties(
    id: string,
    accessToken: string,
  ): Promise<
    Array<{
      propertyKey: string;
      valueNum: number | null;
      valueText: string | null;
      unit: string | null;
      sourceVersion: string;
    }>
  > {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('raw_material_properties')
      .select('property_key, value_num, value_text, unit, source_version')
      .eq('raw_material_id', id)
      .order('property_key', { ascending: true });
    if (error) {
      this.logger.error(
        `Failed to read properties for ${id}: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to read material properties: ${error.message}`,
      );
    }
    return (data ?? []).map((r: any) => ({
      propertyKey: r.property_key,
      valueNum: r.value_num === null ? null : Number(r.value_num),
      valueText: r.value_text,
      unit: r.unit,
      sourceVersion: r.source_version,
    }));
  }

  async findOne(
    id: string,
    userId: string,
    accessToken: string,
  ): Promise<RawMaterialResponseDto> {
    this.logger.log(`Fetching raw material: ${id}`, 'RawMaterialsService');

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_materials')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) {
      this.logger.error(`Raw material not found: ${id}`, 'RawMaterialsService');
      throw new NotFoundException(`Raw material with ID ${id} not found`);
    }

    return RawMaterialResponseDto.fromDatabase(data);
  }

  async create(
    createRawMaterialDto: CreateRawMaterialDto,
    userId: string,
    accessToken: string,
    organizationId: string,
  ): Promise<RawMaterialResponseDto> {
    this.logger.log('Creating raw material', 'RawMaterialsService');

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_materials')
      .insert({
        material_group: createRawMaterialDto.materialGroup,
        grade: createRawMaterialDto.material,
        name: createRawMaterialDto.materialGrade,
        material_type: createRawMaterialDto.materialType,
        material_description: createRawMaterialDto.materialDescription,
        stock_form: createRawMaterialDto.stockForm,
        matl_state: createRawMaterialDto.matlState,
        regrinding: createRawMaterialDto.regrinding,
        regrinding_percentage: createRawMaterialDto.regrindingPercentage,
        clamping_pressure_mpa: createRawMaterialDto.clampingPressureMpa,
        eject_deflection_temp_c: createRawMaterialDto.ejectDeflectionTempC,
        melting_temp_c: createRawMaterialDto.meltingTempC,
        mold_temp_c: createRawMaterialDto.moldTempC,
        density_kg_m3: createRawMaterialDto.densityKgM3,
        specific_heat_melt: createRawMaterialDto.specificHeatMelt,
        thermal_conductivity_melt: createRawMaterialDto.thermalConductivityMelt,
        location: createRawMaterialDto.location,
        cost:
          createRawMaterialDto.costIndia ??
          createRawMaterialDto.cost ??
          createRawMaterialDto.unitCost,
        currency: createRawMaterialDto.currency || 'USD',
        cost_france: createRawMaterialDto.costFrance,
        cost_germany: createRawMaterialDto.costGermany,
        cost_w_europe: createRawMaterialDto.costWEurope,
        cost_usa: createRawMaterialDto.costUsa,
        cost_india: createRawMaterialDto.costIndia,
        cost_e_europe: createRawMaterialDto.costEEurope,
        cost_china: createRawMaterialDto.costChina,
        cost_mexico: createRawMaterialDto.costMexico,
        density: createRawMaterialDto.density,
        ultimate_tensile_strength: createRawMaterialDto.ultimate_tensile_strength,
        yield_tensile_strength: createRawMaterialDto.yield_tensile_strength,
        shearing_strength: createRawMaterialDto.shearing_strength,
        astm_standard: createRawMaterialDto.astm_standard,
        din_standard: createRawMaterialDto.din_standard,
        en_standard: createRawMaterialDto.en_standard,
        jis_standard: createRawMaterialDto.jis_standard,
        shape: createRawMaterialDto.shape,
        strength_coeff_k_mpa: createRawMaterialDto.strengthCoeffKMpa,
        strain_hardening_exponent_n: createRawMaterialDto.strainHardeningExponentN,
        lankford_coefficient_r: createRawMaterialDto.lankfordCoefficientR,
        milling_speed_m_min: createRawMaterialDto.millingSpeedMMin,
        scrap_factor: createRawMaterialDto.scrapFactor,
        user_id: userId,
        organization_id: organizationId,
      })
      .select()
      .single();

    if (error) {
      this.logger.error(
        `Error creating raw material: ${error.message}`,
        'RawMaterialsService',
      );
      this.logger.error(
        `Database error details: ${JSON.stringify(error)}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to create raw material: ${error.message}. Details: ${error.details || 'N/A'}`,
      );
    }

    return RawMaterialResponseDto.fromDatabase(data);
  }

  async createBatch(
    materials: CreateRawMaterialDto[],
    userId: string,
    accessToken: string,
    organizationId: string,
  ): Promise<number> {
    this.logger.log(
      `Batch creating ${materials.length} raw materials`,
      'RawMaterialsService',
    );

    const records = materials.map((dto) => ({
      material_group: dto.materialGroup,
      grade: dto.material,
      name: dto.materialGrade,
      material_type: dto.materialType,
      material_description: dto.materialDescription,
      stock_form: dto.stockForm,
      matl_state: dto.matlState,
      regrinding: dto.regrinding,
      regrinding_percentage: dto.regrindingPercentage,
      clamping_pressure_mpa: dto.clampingPressureMpa,
      eject_deflection_temp_c: dto.ejectDeflectionTempC,
      melting_temp_c: dto.meltingTempC,
      mold_temp_c: dto.moldTempC,
      density_kg_m3: dto.densityKgM3,
      specific_heat_melt: dto.specificHeatMelt,
      thermal_conductivity_melt: dto.thermalConductivityMelt,
      location: dto.location,
      cost: dto.costIndia ?? dto.cost ?? dto.unitCost,
      currency: dto.currency || 'USD',
      cost_france: dto.costFrance,
      cost_germany: dto.costGermany,
      cost_w_europe: dto.costWEurope,
      cost_usa: dto.costUsa,
      cost_india: dto.costIndia,
      cost_e_europe: dto.costEEurope,
      cost_china: dto.costChina,
      cost_mexico: dto.costMexico,
      density: dto.density,
      ultimate_tensile_strength: dto.ultimate_tensile_strength,
      yield_tensile_strength: dto.yield_tensile_strength,
      shearing_strength: dto.shearing_strength,
      hardness: dto.hardness,
      hardness_system: dto.hardnessSystem,
      cut_code: dto.cutCode,
      astm_standard: dto.astm_standard,
      din_standard: dto.din_standard,
      en_standard: dto.en_standard,
      jis_standard: dto.jis_standard,
      shape: dto.shape,
      strength_coeff_k_mpa: dto.strengthCoeffKMpa,
      strain_hardening_exponent_n: dto.strainHardeningExponentN,
      lankford_coefficient_r: dto.lankfordCoefficientR,
      milling_speed_m_min: dto.millingSpeedMMin,
      scrap_factor: dto.scrapFactor,
      user_id: userId,
      organization_id: organizationId,
    }));

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_materials')
      .insert(records)
      .select();

    if (error) {
      this.logger.error(
        `Error batch creating materials: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to batch create materials: ${error.message}`,
      );
    }

    const count = data?.length || 0;
    this.logger.log(
      `Successfully created ${count} materials in batch`,
      'RawMaterialsService',
    );
    return count;
  }

  async remove(id: string, userId: string, accessToken: string) {
    this.logger.log(`Deleting raw material: ${id}`, 'RawMaterialsService');

    await this.findOne(id, userId, accessToken);

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_materials')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(
        `Error deleting raw material: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to delete raw material: ${error.message}`,
      );
    }

    return { message: 'Raw material deleted successfully' };
  }

  async removeAll(userId: string, accessToken: string) {
    this.logger.log(
      `Deleting raw materials owned by the caller's organization`,
      'RawMaterialsService',
    );

    const { count } = await this.databaseService
      .getClient(accessToken)
      .from('raw_materials')
      .select('*', { count: 'exact', head: true })
      .not('id', 'is', null);

    if (count === 0) {
      return { message: 'No materials to delete', deleted: 0 };
    }

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_materials')
      .delete()
      .not('id', 'is', null);

    if (error) {
      this.logger.error(
        `Error deleting raw materials: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to delete raw materials: ${error.message}`,
      );
    }

    this.logger.log(`Successfully deleted ${count} raw materials`, 'RawMaterialsService');
    return { message: `Successfully deleted ${count} raw material(s)`, deleted: count };
  }

  async getEnhancedMaterials(
    query: {
      page: number;
      limit: number;
      materialClass?: string;
      search?: string;
      partFamily?: string;
    },
    userId?: string,
    accessToken?: string,
  ): Promise<{
    items: any[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
    success: boolean;
  }> {
    this.logger.log('Fetching enhanced raw materials', 'RawMaterialsService');

    this.logger.log(
      'Using raw_materials table for enhanced materials',
      'RawMaterialsService',
    );

    let queryBuilder = this.databaseService
      .getUserClient(accessToken)
      .from('raw_materials')
      .select('*', { count: 'exact' });

    if (query.materialClass) {
      queryBuilder = queryBuilder.eq('material_class', query.materialClass);
    }

    let aliasId: string | null = null;
    if (query.search) {
      aliasId = await this.resolveAliasId(query.search, accessToken);
      if (aliasId) {
        queryBuilder = queryBuilder.eq('id', aliasId);
      } else {
        queryBuilder = queryBuilder.or(buildMaterialSearchOrClause(query.search));
      }
    }

    const offset = (query.page - 1) * query.limit;
    if (query.search) {
      queryBuilder = queryBuilder.order('grade', { ascending: true }).limit(1000);
    } else {
      queryBuilder = queryBuilder.range(offset, offset + query.limit - 1);
      queryBuilder = queryBuilder.order('grade', { ascending: true });
    }

    const { data: fetched, error, count } = await queryBuilder;

    if (error) {
      this.logger.error(
        `Enhanced materials query failed: ${error.message}`,
        'RawMaterialsService',
      );
      throw new InternalServerErrorException(
        `Failed to fetch materials: ${error.message}`,
      );
    }

    let data = fetched;
    const matchInfo = new Map<
      string,
      { tier: string; reason: string; isBest: boolean }
    >();
    if (query.search) {
      const ordered = orderByRelevance(query.search, fetched || [], rankableFromDbRow, {
        family: query.partFamily,
        aliasRowIds: aliasId ? new Set([aliasId]) : undefined,
      });
      for (const { item, tier, reason, isBest } of ordered)
        matchInfo.set(item.id, { tier, reason, isBest });
      data = ordered.slice(offset, offset + query.limit).map((o) => o.item);
    }

    const transformedData = (data || []).map((item) => {
      const materialName = item.grade || 'Unknown Material';
      const materialGrade = item.name || '';

      return {
        id: item.id,
        materialName: materialName,
        materialGrade: materialGrade,
        materialClass: item.material_class ?? null,
        costPerKg: item.cost || 0,
        costPerUnit: item.cost || 0,
        unitType: 'kg',
        densityKgM3: item.density_kg_m3 || null,
        utsMpa: item.ultimate_tensile_strength || item.uts_mpa || null,
        ytsMpa: item.yield_strength_mpa || null,
        shearingStrength: item.shearing_strength || null,
        elasticModulusGpa: item.elastic_modulus_gpa || null,
        hardnessValue: item.hardness || null,
        hardnessScale: item.hardness_scale || null,
        meltingTempCelsius: item.melting_temp_c || item.melting_temp_celsius || null,
        ejectDeflectionTempCelsius:
          item.eject_deflection_temp_c || item.eject_deflection_temp_celsius || null,
        thermalConductivityWMK:
          item.thermal_conductivity_melt || item.thermal_conductivity_w_m_k || null,
        specificHeatJGK: item.specific_heat_melt || item.specific_heat_j_g_k || null,
        maxServiceTempCelsius: item.max_service_temp_celsius || null,
        moldTempCelsiusMin: item.mold_temp_c || item.mold_temp_celsius_min || null,
        moldTempCelsiusMax: item.mold_temp_c || item.mold_temp_celsius_max || null,
        clampingPressureMpa: item.clamping_pressure_mpa || null,
        injectionPressureMpaMin: item.injection_pressure_mpa_min || null,
        injectionPressureMpaMax: item.injection_pressure_mpa_max || null,
        shrinkageRatePercent:
          item.regrinding_percentage || item.shrinkage_rate_percent || null,
        storageLocation: item.location || item.storage_location || '',
        leadTimeDays: item.lead_time_days || null,
        minimumOrderQuantity: item.minimum_order_quantity || null,
        qualityGrade: item.quality_grade || '',
        shape: item.shape || '',
        status: 'active',
        createdAt: item.created_at || new Date().toISOString(),
        updatedAt: item.updated_at || new Date().toISOString(),
        matchTier: matchInfo.get(item.id)?.tier,
        matchReason: matchInfo.get(item.id)?.reason,
        matchIsBest: matchInfo.get(item.id)?.isBest,
      };
    });

    if (query.partFamily && !query.search) {
      const family = query.partFamily;
      transformedData.sort((a, b) => {
        const rankA = shapeRankForFamily(a.shape, family);
        const rankB = shapeRankForFamily(b.shape, family);
        if (rankA !== rankB) return rankA - rankB;
        return (a.materialName ?? '').localeCompare(b.materialName ?? '');
      });
    }

    return {
      items: transformedData,
      pagination: {
        page: query.page,
        limit: query.limit,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / query.limit),
        hasNext: query.page < Math.ceil((count || 0) / query.limit),
        hasPrev: query.page > 1,
      },
      success: true,
    };
  }
}
