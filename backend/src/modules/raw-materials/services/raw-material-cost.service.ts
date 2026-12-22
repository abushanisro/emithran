import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
} from '@nestjs/common';
import { Logger } from '../../../common/logger/logger.service';
import { DatabaseService } from '../../../common/database/database.service';
import { ExchangeRateService } from '../../../common/exchange-rate/exchange-rate.service';
import { LOCATION_INFO } from '../../bom-items/costing/shared/core/location-info';
import { RAW_MATERIAL_PRICE_CURRENCY } from '../../bom-items/costing/shared/core/material-location-price';
import { declareCostRecordCurrency } from '../../bom-items/costing/shared/core/persisted-currency-contract';
import {
  CreateRawMaterialCostDto,
  UpdateRawMaterialCostDto,
  QueryRawMaterialCostsDto,
  RawMaterialCostResponseDto,
  RawMaterialCostListResponseDto,
} from '../dto/raw-material-cost.dto';
import {
  RawMaterialCostCalculationEngine,
  RawMaterialCostInput,
} from '../engines/raw-material-cost-calculation.engine';
import {
  escapeLikePattern,
  orIlikeContains,
  quoteFilterValue,
} from '../../../common/db/postgrest-filter';

@Injectable()
export class RawMaterialCostService {
  private readonly calculationEngine: RawMaterialCostCalculationEngine;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
    private readonly exchangeRateService: ExchangeRateService,
  ) {
    this.calculationEngine = new RawMaterialCostCalculationEngine();
  }

  async findAll(
    query: QueryRawMaterialCostsDto,
    userId?: string,
    accessToken?: string,
  ): Promise<RawMaterialCostListResponseDto> {
    this.logger.log('Fetching all raw material costs', 'RawMaterialCostService');

    const page = query.page || 1;
    const limit = Math.min(query.limit || 10, 100);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let queryBuilder = this.databaseService
      .getUserClient(accessToken)
      .from('raw_material_cost_records')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (query.isActive !== undefined) {
      queryBuilder = queryBuilder.eq('is_active', query.isActive);
    }

    if (query.search) {
      queryBuilder = queryBuilder.or(
        orIlikeContains(['material_name', 'cost_name'], query.search),
      );
    }

    if (query.materialCategory) {
      queryBuilder = queryBuilder.eq('material_category', query.materialCategory);
    }

    if (query.materialType) {
      queryBuilder = queryBuilder.eq('material_type', query.materialType);
    }

    if (query.bomItemId) {
      queryBuilder = queryBuilder.eq('bom_item_id', query.bomItemId);
    }

    if (query.projectId) {
      queryBuilder = queryBuilder.eq('project_id', query.projectId);
    }

    const { data, error, count } = await queryBuilder;

    if (error) {
      this.logger.error(
        `Error fetching raw material costs: ${error.message}`,
        'RawMaterialCostService',
      );
      throw new InternalServerErrorException(
        `Failed to fetch raw material costs: ${error.message}`,
      );
    }

    const rows = data || [];
    const missingIds = [
      ...new Set(
        rows
          .filter((r) => !r.material_name && r.material_id)
          .map((r) => String(r.material_id)),
      ),
    ];
    const materialMap = new Map<string, string>();
    if (missingIds.length > 0) {
      const { data: mats } = await this.databaseService
        .getUserClient(accessToken)
        .from('raw_materials')
        .select('id, grade')
        .in('id', missingIds);
      (mats || []).forEach((m) => materialMap.set(String(m.id), m.grade));
    }
    const enriched = rows.map((r) =>
      !r.material_name && r.material_id && materialMap.has(String(r.material_id))
        ? { ...r, material_name: materialMap.get(String(r.material_id)) }
        : r,
    );

    const records = enriched.map((row) => RawMaterialCostResponseDto.fromDatabase(row));
    const total = count || 0;
    const totalPages = Math.ceil(total / limit);

    return {
      records,
      total,
      page,
      limit,
      totalPages,
    };
  }

  async findOne(
    id: string,
    userId: string,
    accessToken: string,
  ): Promise<RawMaterialCostResponseDto> {
    this.logger.log(`Fetching raw material cost: ${id}`, 'RawMaterialCostService');

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_material_cost_records')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) {
      this.logger.error(`Raw material cost not found: ${id}`, 'RawMaterialCostService');
      throw new NotFoundException(`Raw material cost with ID ${id} not found`);
    }

    let row = data;
    if (!row.material_name && row.material_id) {
      const { data: mat } = await this.databaseService
        .getClient(accessToken)
        .from('raw_materials')
        .select('grade')
        .eq('id', String(row.material_id))
        .single();
      if (mat?.grade) row = { ...row, material_name: mat.grade };
    }

    const recalculatedData = this.recalculateRecord(row);

    return RawMaterialCostResponseDto.fromDatabase(recalculatedData);
  }

  async create(
    createDto: CreateRawMaterialCostDto,
    userId: string,
    accessToken: string,
    organizationId?: string,
  ): Promise<RawMaterialCostResponseDto> {
    this.logger.log('Creating raw material cost record', 'RawMaterialCostService');

    let resolvedUnitCost = createDto.unitCost ?? 0;
    let priceLookupFailed = false;
    let priceFallbackWarning: string | undefined;
    let currencyProvenance = declareCostRecordCurrency({});
    if (resolvedUnitCost === 0 && createDto.materialName) {
      const lookup = await this.lookupMaterialPrice(
        accessToken,
        createDto.materialName,
        createDto.country ?? '',
      );
      if (lookup.found && lookup.price > 0) {
        const rates = await this.exchangeRateService.getSnapshot(
          accessToken,
          organizationId ?? null,
        );
        resolvedUnitCost = rates.toUsd(lookup.price, lookup.currency);
        currencyProvenance = declareCostRecordCurrency({
          declaredCurrency: 'USD',
          convertedFrom: {
            fromCurrency: lookup.currency,
            rateToStored: rates.toUsd(1, lookup.currency),
          },
        });
      } else {
        resolvedUnitCost = lookup.price;
      }
      priceLookupFailed = !lookup.found;
      priceFallbackWarning = lookup.warning;
    }

    const calculationInput: RawMaterialCostInput = {
      materialId: createDto.materialId,
      materialName: createDto.materialName,
      materialCategory: createDto.materialCategory,
      materialType: createDto.materialType,
      materialCostId: createDto.materialCostId,
      costName: createDto.costName,
      unitCost: resolvedUnitCost,
      reclaimRate: createDto.reclaimRate || 0,
      uom: createDto.uom || 'KG',
      grossUsage: createDto.grossUsage,
      netUsage: createDto.netUsage,
      scrap: createDto.scrap,
      overhead: createDto.overhead,
    };

    let calculationResult: ReturnType<typeof this.calculationEngine.calculate>;
    try {
      calculationResult = this.calculationEngine.calculate(calculationInput);
    } catch (err: any) {
      throw new BadRequestException(err.message || 'Invalid raw material cost input');
    }

    const recordData = {
      material_category_id: createDto.materialCategoryId,
      material_type_id: createDto.materialTypeId,
      material_id: createDto.materialId,
      material_name: createDto.materialName || '',
      material_category: createDto.materialCategory || '',
      material_type: createDto.materialType || '',
      material_group: createDto.materialGroup || '',
      material_description: createDto.materialDescription || '',
      stock_label: createDto.stockLabel || null,
      country: createDto.country || '',
      quarter: createDto.quarter || 'q1',

      material_cost_id: createDto.materialCostId,
      cost_name: createDto.costName || '',
      unit_cost: resolvedUnitCost,
      reclaim_rate: createDto.reclaimRate || 0,
      uom: createDto.uom || 'KG',

      gross_usage: createDto.grossUsage,
      net_usage: createDto.netUsage,
      scrap: createDto.scrap,
      overhead: createDto.overhead,
      gross_usage_is_overridden: createDto.grossUsageIsOverridden ?? false,
      gross_usage_override_reason: createDto.grossUsageIsOverridden
        ? (createDto.grossUsageOverrideReason ?? null)
        : null,

      total_cost: calculationResult.totalCost,
      gross_material_cost: calculationResult.grossMaterialCost,
      reclaim_value: calculationResult.reclaimValue,
      net_material_cost: calculationResult.netMaterialCost,
      scrap_adjustment: calculationResult.scrapAdjustment,
      overhead_cost: calculationResult.overheadCost,
      total_cost_per_unit: calculationResult.totalCostPerUnit,
      effective_cost_per_unit: calculationResult.effectiveCostPerUnit,
      material_utilization_rate: calculationResult.materialUtilizationRate,
      scrap_rate: calculationResult.scrapRate,

      calculation_breakdown: calculationResult,

      is_active: createDto.isActive !== false,
      notes: priceLookupFailed
        ? `⚠ No price found in raw_materials for "${createDto.materialName}" at ${createDto.country || 'this location'} — unit cost defaulted to $0. Add pricing data or enter unit cost manually.${createDto.notes ? ` ${createDto.notes}` : ''}`
        : priceFallbackWarning
          ? `⚠ ${priceFallbackWarning}${createDto.notes ? ` ${createDto.notes}` : ''}`
          : createDto.notes,
      user_id: userId,
      organization_id: organizationId ?? null,

      bom_item_id: createDto.bomItemId,
      process_route_id: createDto.processRouteId,
      project_id: createDto.projectId,

      ...currencyProvenance,
    };

    this.logger.log(
      `Inserting data: ${JSON.stringify(recordData, null, 2)}`,
      'RawMaterialCostService',
    );

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_material_cost_records')
      .insert(recordData)
      .select()
      .single();

    if (error || !data) {
      this.logger.error(
        `Error creating raw material cost: ${error?.message}`,
        'RawMaterialCostService',
      );
      throw new InternalServerErrorException(
        `Failed to create raw material cost: ${error?.message}`,
      );
    }

    return RawMaterialCostResponseDto.fromDatabase(data);
  }

  async update(
    id: string,
    updateDto: UpdateRawMaterialCostDto,
    userId: string,
    accessToken: string,
    declaredCurrency?: string,
    engineUnitCostUsd?: number,
  ): Promise<RawMaterialCostResponseDto> {
    this.logger.log(`Updating raw material cost: ${id}`, 'RawMaterialCostService');

    const { data: existing, error: fetchError } = await this.databaseService
      .getClient(accessToken)
      .from('raw_material_cost_records')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchError || !existing) {
      this.logger.error(`Raw material cost not found: ${id}`, 'RawMaterialCostService');
      throw new NotFoundException(`Raw material cost with ID ${id} not found`);
    }

    const merged = {
      materialId: updateDto.materialId ?? existing.material_id,
      materialName: updateDto.materialName ?? existing.material_name,
      materialCategory: updateDto.materialCategory ?? existing.material_category,
      materialType: updateDto.materialType ?? existing.material_type,
      materialCostId: updateDto.materialCostId ?? existing.material_cost_id,
      costName: updateDto.costName ?? existing.cost_name,
      unitCost: updateDto.unitCost ?? parseFloat(existing.unit_cost),
      reclaimRate: updateDto.reclaimRate ?? parseFloat(existing.reclaim_rate || '0'),
      uom: updateDto.uom ?? existing.uom,
      grossUsage: updateDto.grossUsage ?? parseFloat(existing.gross_usage),
      netUsage: updateDto.netUsage ?? parseFloat(existing.net_usage),
      scrap: updateDto.scrap ?? parseFloat(existing.scrap),
      overhead: updateDto.overhead ?? parseFloat(existing.overhead),
    };

    const calculationResult = this.calculationEngine.calculate(merged);

    const updateData: any = {};

    if (updateDto.materialCategoryId !== undefined)
      updateData.material_category_id = updateDto.materialCategoryId;
    if (updateDto.materialTypeId !== undefined)
      updateData.material_type_id = updateDto.materialTypeId;
    if (updateDto.materialId !== undefined) updateData.material_id = updateDto.materialId;
    if (updateDto.materialName !== undefined)
      updateData.material_name = updateDto.materialName;
    if (updateDto.materialCategory !== undefined)
      updateData.material_category = updateDto.materialCategory;
    if (updateDto.materialType !== undefined)
      updateData.material_type = updateDto.materialType;
    if (updateDto.materialGroup !== undefined)
      updateData.material_group = updateDto.materialGroup;
    if (updateDto.materialDescription !== undefined)
      updateData.material_description = updateDto.materialDescription;
    if (updateDto.stockLabel !== undefined)
      updateData.stock_label = updateDto.stockLabel || null;
    if (updateDto.country !== undefined) updateData.country = updateDto.country;
    if (updateDto.quarter !== undefined) updateData.quarter = updateDto.quarter;
    if (updateDto.materialCostId !== undefined)
      updateData.material_cost_id = updateDto.materialCostId;
    if (updateDto.costName !== undefined) updateData.cost_name = updateDto.costName;
    if (updateDto.unitCost !== undefined) updateData.unit_cost = updateDto.unitCost;
    if (updateDto.reclaimRate !== undefined)
      updateData.reclaim_rate = updateDto.reclaimRate;
    if (updateDto.uom !== undefined) updateData.uom = updateDto.uom;
    if (updateDto.grossUsage !== undefined) updateData.gross_usage = updateDto.grossUsage;
    if (updateDto.netUsage !== undefined) updateData.net_usage = updateDto.netUsage;
    if (updateDto.scrap !== undefined) updateData.scrap = updateDto.scrap;
    if (updateDto.overhead !== undefined) updateData.overhead = updateDto.overhead;
    if (updateDto.isActive !== undefined) updateData.is_active = updateDto.isActive;
    if (updateDto.notes !== undefined) updateData.notes = updateDto.notes;
    if (declaredCurrency)
      Object.assign(updateData, declareCostRecordCurrency({ declaredCurrency }));
    if (engineUnitCostUsd !== undefined)
      updateData.engine_unit_cost_usd = engineUnitCostUsd;
    if (updateDto.grossUsageIsOverridden !== undefined) {
      updateData.gross_usage_is_overridden = updateDto.grossUsageIsOverridden;
      updateData.gross_usage_override_reason = updateDto.grossUsageIsOverridden
        ? (updateDto.grossUsageOverrideReason ?? null)
        : null;
    }
    if (updateDto.bomItemId !== undefined) updateData.bom_item_id = updateDto.bomItemId;
    if (updateDto.processRouteId !== undefined)
      updateData.process_route_id = updateDto.processRouteId;
    if (updateDto.projectId !== undefined) updateData.project_id = updateDto.projectId;

    updateData.total_cost = calculationResult.totalCost;
    updateData.gross_material_cost = calculationResult.grossMaterialCost;
    updateData.reclaim_value = calculationResult.reclaimValue;
    updateData.net_material_cost = calculationResult.netMaterialCost;
    updateData.scrap_adjustment = calculationResult.scrapAdjustment;
    updateData.overhead_cost = calculationResult.overheadCost;
    updateData.total_cost_per_unit = calculationResult.totalCostPerUnit;
    updateData.effective_cost_per_unit = calculationResult.effectiveCostPerUnit;
    updateData.material_utilization_rate = calculationResult.materialUtilizationRate;
    updateData.scrap_rate = calculationResult.scrapRate;
    updateData.calculation_breakdown = calculationResult;

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_material_cost_records')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error || !data) {
      this.logger.error(
        `Error updating raw material cost: ${error?.message}`,
        'RawMaterialCostService',
      );
      throw new NotFoundException(`Failed to update raw material cost with ID ${id}`);
    }

    return RawMaterialCostResponseDto.fromDatabase(data);
  }

  async remove(
    id: string,
    userId: string,
    accessToken: string,
  ): Promise<{ message: string }> {
    this.logger.log(`Deleting raw material cost: ${id}`, 'RawMaterialCostService');

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('raw_material_cost_records')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(
        `Error deleting raw material cost: ${error.message}`,
        'RawMaterialCostService',
      );
      throw new InternalServerErrorException(
        `Failed to delete raw material cost: ${error.message}`,
      );
    }

    return { message: 'Raw material cost deleted successfully' };
  }

  async calculateOnly(input: RawMaterialCostInput): Promise<any> {
    this.logger.log('Calculating raw material cost (no save)', 'RawMaterialCostService');

    try {
      const result = this.calculationEngine.calculate(input);
      return result;
    } catch (error) {
      this.logger.error(`Calculation error: ${error.message}`, 'RawMaterialCostService');
      throw new InternalServerErrorException(`Calculation failed: ${error.message}`);
    }
  }

  private recalculateRecord(record: any): any {
    const input: RawMaterialCostInput = {
      materialId: record.material_id,
      materialName: record.material_name,
      materialCategory: record.material_category,
      materialType: record.material_type,
      materialCostId: record.material_cost_id,
      costName: record.cost_name,
      unitCost: parseFloat(record.unit_cost) || 0,
      reclaimRate: parseFloat(record.reclaim_rate) || 0,
      uom: record.uom,
      grossUsage: parseFloat(record.gross_usage) || 0,
      netUsage: parseFloat(record.net_usage) || 0,
      scrap: parseFloat(record.scrap) || 0,
      overhead: parseFloat(record.overhead) || 0,
    };

    const calculationResult = this.calculationEngine.calculate(input);

    return {
      ...record,
      total_cost: calculationResult.totalCost,
      gross_material_cost: calculationResult.grossMaterialCost,
      reclaim_value: calculationResult.reclaimValue,
      net_material_cost: calculationResult.netMaterialCost,
      scrap_adjustment: calculationResult.scrapAdjustment,
      overhead_cost: calculationResult.overheadCost,
      total_cost_per_unit: calculationResult.totalCostPerUnit,
      effective_cost_per_unit: calculationResult.effectiveCostPerUnit,
      material_utilization_rate: calculationResult.materialUtilizationRate,
      scrap_rate: calculationResult.scrapRate,
      calculation_breakdown: calculationResult,
    };
  }

  private async lookupMaterialPrice(
    accessToken: string,
    materialName: string,
    country: string,
  ): Promise<MaterialPriceLookup> {
    const g = materialName.trim();
    const local = priceColumnOf(country);
    const columns =
      local && local !== 'cost_india'
        ? `${local}, cost_india, density`
        : 'cost_india, density';
    const client = this.databaseService.getClient(accessToken);
    const fail = (message: string): never => {
      this.logger.error(
        `Material price lookup failed for "${materialName}" (${country}): ${message}`,
        'RawMaterialCostService',
      );
      throw new InternalServerErrorException(
        `Failed to look up a price for "${materialName}": ${message}`,
      );
    };

    const exact = await client
      .from('raw_materials')
      .select(`name, grade, ${columns}`)
      .or(
        `name.ilike.${quoteFilterValue(escapeLikePattern(g))},grade.ilike.${quoteFilterValue(escapeLikePattern(g))}`,
      )
      .not('density', 'is', null)
      .limit(20);
    if (exact.error) fail(exact.error.message);
    const exactRows = orderExactNameFirst(
      (exact.data ?? []) as unknown as Array<Record<string, unknown>>,
      g,
    );
    if (exactRows.length > 0) return pickRegionalMaterialPrice(exactRows, country);

    const tokens = g.split(/[\s\-\/]+/).filter((t) => t.length >= 3);
    let query = client
      .from('raw_materials')
      .select(`name, grade, ${columns}`)
      .not('density', 'is', null);
    for (const t of tokens.length > 1 ? tokens : [g])
      query = query.or(orIlikeContains(['name', 'grade'], t));
    const { data, error } = await query.limit(5);
    if (error) fail(error.message);
    return pickRegionalMaterialPrice(
      orderExactNameFirst((data ?? []) as unknown as Array<Record<string, unknown>>, g),
      country,
    );
  }
}

function priceColumnOf(country: string): string | undefined {
  return Object.hasOwn(LOCATION_INFO, country)
    ? LOCATION_INFO[country].materialCol
    : undefined;
}

export type MaterialPriceSource = 'local' | 'fallback_india' | 'none';

export interface MaterialPriceLookup {
  price: number;
  found: boolean;
  currency: string;
  priceSource: MaterialPriceSource;
  warning?: string;
}

export function orderExactNameFirst(
  rows: ReadonlyArray<Record<string, unknown>>,
  materialName: string,
): Array<Record<string, unknown>> {
  const want = materialName.trim().toLowerCase();
  const isNamed = (r: Record<string, unknown>) =>
    typeof r['name'] === 'string' && (r['name'] as string).trim().toLowerCase() === want;
  return [...rows.filter(isNamed), ...rows.filter((r) => !isNamed(r))];
}

export function pickRegionalMaterialPrice(
  rows: Record<string, unknown>[],
  country: string,
): MaterialPriceLookup {
  const local = priceColumnOf(country);
  const currency = RAW_MATERIAL_PRICE_CURRENCY;
  const positive = (v: unknown): number | null => {
    const n = parseFloat(String(v));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  if (local) {
    for (const row of rows) {
      const p = positive(row[local]);
      if (p !== null) return { price: p, found: true, currency, priceSource: 'local' };
    }
  }
  if (local !== 'cost_india') {
    for (const row of rows) {
      const p = positive(row.cost_india);
      if (p === null) continue;
      const where = country || '(no location given)';
      const why = local
        ? `has no ${where} price for this material`
        : `has no price column for location "${where}"`;
      return {
        price: p,
        found: true,
        currency,
        priceSource: 'fallback_india',
        warning: `raw_materials ${why}; the India price was used, so this is not a ${where} price.`,
      };
    }
  }
  return { price: 0, found: false, currency, priceSource: 'none' };
}
