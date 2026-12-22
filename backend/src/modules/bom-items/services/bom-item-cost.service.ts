import { Injectable, NotFoundException } from '@nestjs/common';
import { Logger } from '../../../common/logger/logger.service';
import { DatabaseService } from '../../../common/database/database.service';
import {
  ExchangeRateService,
  organizationIdOf,
} from '../../../common/exchange-rate/exchange-rate.service';
import { ROLLUP_REPORTING_CURRENCY } from '../costing/shared/core/persisted-currency-contract';
import {
  computeCurrencyAwareRollup,
  RollupInputKind,
  RollupSourceAmount,
} from './bom-item-rollup';
import {
  BomItemCostDto,
  BomItemCostSummaryDto,
  UpdateBomItemCostDto,
} from '../dto/bom-item-cost.dto';
import { snakeCase } from 'snake-case';
import { camelCase } from 'camel-case';

export const MAX_BOM_TREE_DEPTH = 100;

@Injectable()
export class BomItemCostService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
    private readonly exchangeRateService: ExchangeRateService,
  ) {}

  private transformToCamelCase(obj: any): any {
    if (!obj) return obj;
    const transformed: any = {};
    for (const key in obj) {
      transformed[camelCase(key)] = obj[key];
    }
    return transformed;
  }

  private transformToSnakeCase(obj: any): any {
    if (!obj) return obj;
    const transformed: any = {};
    for (const key in obj) {
      transformed[snakeCase(key)] = obj[key];
    }
    return transformed;
  }

  async getOrCreateCost(
    bomItemId: string,
    userId: string,
    accessToken: string,
    organizationId?: string,
  ): Promise<BomItemCostDto> {
    const { data: existing, error: fetchError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_item_costs')
      .select('*')
      .eq('bom_item_id', bomItemId)
      .single();

    if (!fetchError && existing) {
      return this.transformToCamelCase(existing) as BomItemCostDto;
    }

    const { data: newRecord, error: createError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_item_costs')
      .insert({
        bom_item_id: bomItemId,
        user_id: userId,
        organization_id: organizationId ?? null,
      })
      .select()
      .single();

    if (createError || !newRecord) {
      this.logger.error(
        `Error creating cost record: ${createError?.message}`,
        'BomItemCostService',
      );
      throw new NotFoundException(
        `Failed to create cost record for BOM item ${bomItemId}`,
      );
    }

    return this.transformToCamelCase(newRecord) as BomItemCostDto;
  }

  async updateCost(
    bomItemId: string,
    userId: string,
    updateDto: UpdateBomItemCostDto,
    accessToken: string,
  ): Promise<BomItemCostDto> {
    const snakeData = this.transformToSnakeCase(updateDto);

    const updateData: any = { ...snakeData };

    const { data: updated, error } = await this.databaseService
      .getClient(accessToken)
      .from('bom_item_costs')
      .update({
        ...updateData,
        is_stale: false,
        updated_at: new Date().toISOString(),
      })
      .eq('bom_item_id', bomItemId)
      .select()
      .single();

    if (error || !updated) {
      this.logger.error(`Error updating cost: ${error?.message}`, 'BomItemCostService');
      throw new NotFoundException(`Cost record not found for BOM item ${bomItemId}`);
    }

    await this.recalculateParentCosts(bomItemId, userId, accessToken);

    return this.transformToCamelCase(updated) as BomItemCostDto;
  }

  async getChildrenCosts(
    bomItemId: string,
    userId: string,
    accessToken: string,
  ): Promise<BomItemCostDto[]> {
    const { data: childItems, error: itemsError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('id')
      .eq('parent_item_id', bomItemId)
      .order('sort_order');

    if (itemsError) {
      this.logger.error(
        `Error fetching child items: ${itemsError.message}`,
        'BomItemCostService',
      );
      return [];
    }

    if (!childItems || childItems.length === 0) {
      return [];
    }

    const childIds = childItems.map((item) => item.id);

    const { data: costs, error: costsError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_item_costs')
      .select('*')
      .in('bom_item_id', childIds);

    if (costsError) {
      this.logger.error(
        `Error fetching children costs: ${costsError.message}`,
        'BomItemCostService',
      );
      return [];
    }

    return (costs || []).map((row) => this.transformToCamelCase(row) as BomItemCostDto);
  }

  async recalculateCost(
    bomItemId: string,
    userId: string,
    accessToken: string,
    organizationId?: string,
  ): Promise<BomItemCostDto> {
    const { data: item, error: itemError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('id, quantity, parent_item_id, organization_id')
      .eq('id', bomItemId)
      .single();

    if (itemError || !item) {
      this.logger.error(`BOM item not found: ${bomItemId}`, 'BomItemCostService');
      throw new NotFoundException(`BOM item ${bomItemId} not found`);
    }

    const costRecord = await this.getOrCreateCost(
      bomItemId,
      userId,
      accessToken,
      organizationId,
    );

    const { data: children, error: childrenError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('id, quantity')
      .eq('parent_item_id', bomItemId);

    const client = this.databaseService.getClient(accessToken);
    const amounts: RollupSourceAmount[] = [];

    if (!childrenError && children && children.length > 0) {
      const childIds = children.map((c) => c.id);
      const { data: childCosts, error: costsError } = await client
        .from('bom_item_costs')
        .select('bom_item_id, total_cost, currency_code, currency_integrity')
        .in('bom_item_id', childIds);
      if (costsError) {
        this.logger.error(
          `Error fetching children costs: ${costsError.message}`,
          'BomItemCostService',
        );
        throw new NotFoundException(
          `Cannot roll up ${bomItemId}: children costs unavailable`,
        );
      }
      for (const child of children) {
        const cc = childCosts?.find((x) => x.bom_item_id === child.id);
        if (!cc) continue;
        amounts.push({
          kind: 'direct_children',
          amount: (parseFloat(cc.total_cost) || 0) * (parseFloat(child.quantity) || 1),
          currency: cc.currency_code ?? null,
          basis: cc.currency_integrity === 'consistent' ? 'local' : 'legacy_unverified',
          ref: child.id,
        });
      }
    }

    const sources: Array<{
      table: string;
      kind: RollupInputKind;
      amountCol: string;
      hasCurrency: boolean;
    }> = [
      {
        table: 'raw_material_cost_records',
        kind: 'raw_material',
        amountCol: 'total_cost',
        hasCurrency: true,
      },
      {
        table: 'packaging_logistics_cost_records',
        kind: 'packaging_logistics',
        amountCol: 'total_cost',
        hasCurrency: true,
      },
      {
        table: 'procured_parts_cost_records',
        kind: 'procured_parts',
        amountCol: 'total_cost',
        hasCurrency: true,
      },
      {
        table: 'tooling_cost_records',
        kind: 'tooling',
        amountCol: 'total_cost',
        hasCurrency: true,
      },
      {
        table: 'process_cost_records',
        kind: 'process',
        amountCol: 'total_cost_per_part',
        hasCurrency: true,
      },
    ];

    for (const src of sources) {
      const { data, error } = await client
        .from(src.table)
        .select(`id, ${src.amountCol}, currency, cost_currency_basis`)
        .eq('bom_item_id', bomItemId)
        .eq('is_active', true);
      if (error) {
        this.logger.error(
          `Rollup source ${src.table} unreadable: ${error.message}`,
          'BomItemCostService',
        );
        throw new NotFoundException(
          `Cannot roll up ${bomItemId}: ${src.table} could not be read (${error.message})`,
        );
      }
      for (const row of data ?? []) {
        amounts.push({
          kind: src.kind,
          amount: parseFloat((row as Record<string, any>)[src.amountCol]) || 0,
          currency: (row as Record<string, any>).currency ?? null,
          basis: (row as Record<string, any>).cost_currency_basis ?? null,
          ref: (row as Record<string, any>).id ?? null,
        });
      }
    }

    const rates = await this.exchangeRateService.getSnapshot(
      accessToken,
      organizationIdOf(item),
    );
    const reportingCurrency = ROLLUP_REPORTING_CURRENCY;
    const rollup = computeCurrencyAwareRollup({
      amounts,
      reportingCurrency,
      rateToReporting: (from) =>
        from === reportingCurrency
          ? 1
          : (rates.convertOptional(from, reportingCurrency) ?? null),
    });

    const patch: Record<string, unknown> = {
      currency_integrity: rollup.integrity,
      rollup_provenance: rollup.provenance as unknown as Record<string, unknown>,
      updated_at: new Date().toISOString(),
    };

    if (rollup.trusted && rollup.totals) {
      const t = rollup.totals;
      const sgaPercentage = parseFloat(costRecord.sgaPercentage as any) || 0;
      const profitPercentage = parseFloat(costRecord.profitPercentage as any) || 0;
      Object.assign(patch, {
        currency_code: rollup.reportingCurrency,
        raw_material_cost: t.raw_material,
        packaging_logistics_cost: t.packaging_logistics,
        procured_parts_cost: t.procured_parts,
        process_cost: t.process,
        tooling_cost: t.tooling,
        direct_children_cost: t.direct_children,
        own_cost: t.own_cost,
        total_cost: t.total_cost,
        unit_cost: t.unit_cost,
        extended_cost: t.total_cost * (parseFloat(item.quantity) || 1),
        selling_price:
          t.total_cost * (1 + sgaPercentage / 100) * (1 + profitPercentage / 100),
        is_stale: false,
        last_calculated_at: new Date().toISOString(),
      });
    } else {
      patch.is_stale = true;
      this.logger.warn(
        `Rollup for ${bomItemId} left stale (${rollup.integrity}): untrusted inputs ` +
          `[${rollup.provenance.untrustedKinds.join(', ')}]`,
        'BomItemCostService',
      );
    }

    const { data: updated, error: updateError } = await client
      .from('bom_item_costs')
      .update(patch)
      .eq('bom_item_id', bomItemId)
      .select()
      .single();

    if (updateError || !updated) {
      this.logger.error(
        `Error updating cost: ${updateError?.message}`,
        'BomItemCostService',
      );
      throw new NotFoundException(`Failed to update cost for BOM item ${bomItemId}`);
    }

    this.logger.log(
      rollup.trusted && rollup.totals
        ? `Rolled up BOM item ${bomItemId}: total=${rollup.totals.total_cost} ${rollup.reportingCurrency} ` +
            `(integrity=${rollup.integrity}, rates=${JSON.stringify(rollup.provenance.fxRates)})`
        : `Rolled up BOM item ${bomItemId}: no total written (integrity=${rollup.integrity}), money left unchanged`,
      'BomItemCostService',
    );

    return this.transformToCamelCase(updated) as BomItemCostDto;
  }

  async refreshUpward(
    bomItemId: string,
    userId: string,
    accessToken: string,
    organizationId?: string,
  ): Promise<void> {
    await this.recalculateCost(bomItemId, userId, accessToken, organizationId);
    await this.recalculateParentCosts(bomItemId, userId, accessToken, organizationId);
  }

  async recalculateParentCosts(
    bomItemId: string,
    userId: string,
    accessToken: string,
    organizationId?: string,
    seen: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    if (seen.has(bomItemId) || seen.size >= MAX_BOM_TREE_DEPTH) return;
    const { data: item, error } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('parent_item_id')
      .eq('id', bomItemId)
      .single();

    if (error || !item || !item.parent_item_id) {
      return;
    }

    const parentItemId = item.parent_item_id;

    await this.recalculateCost(parentItemId, userId, accessToken, organizationId);

    await this.recalculateParentCosts(
      parentItemId,
      userId,
      accessToken,
      organizationId,
      new Set([...seen, bomItemId]),
    );
  }

  async recalculateAllCosts(
    bomId: string,
    userId: string,
    accessToken: string,
    organizationId?: string,
  ): Promise<void> {
    this.logger.log(
      `Starting full cost recalculation for BOM ${bomId}`,
      'BomItemCostService',
    );

    const { data: allItems, error: itemsError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('id, parent_item_id')
      .eq('bom_id', bomId);

    if (itemsError || !allItems) {
      this.logger.error(
        `Error fetching BOM items: ${itemsError?.message}`,
        'BomItemCostService',
      );
      return;
    }

    const children = new Map<string, string[]>();
    const roots: string[] = [];

    for (const item of allItems) {
      if (!item.parent_item_id) {
        roots.push(item.id);
      } else {
        if (!children.has(item.parent_item_id)) {
          children.set(item.parent_item_id, []);
        }
        children.get(item.parent_item_id)!.push(item.id);
      }
    }

    const processOrder: string[] = [];
    const visited = new Set<string>();

    function dfs(itemId: string) {
      if (visited.has(itemId)) return;
      visited.add(itemId);

      const itemChildren = children.get(itemId) || [];
      for (const childId of itemChildren) {
        dfs(childId);
      }

      processOrder.push(itemId);
    }

    for (const rootId of roots) {
      dfs(rootId);
    }

    for (const itemId of processOrder) {
      await this.recalculateCost(itemId, userId, accessToken, organizationId);
    }

    this.logger.log(
      `Completed full cost recalculation for BOM ${bomId}: ${processOrder.length} items processed`,
      'BomItemCostService',
    );
  }

  async getCostHierarchy(
    bomItemId: string,
    userId: string,
    accessToken: string,
    above: ReadonlySet<string> = new Set(),
  ): Promise<BomItemCostSummaryDto> {
    const { data: item, error: itemError } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('id, name, item_type')
      .eq('id', bomItemId)
      .single();

    if (itemError || !item) {
      this.logger.error(`BOM item not found: ${bomItemId}`, 'BomItemCostService');
      throw new NotFoundException(`BOM item ${bomItemId} not found`);
    }

    const { data: cost } = await this.databaseService
      .getClient(accessToken)
      .from('bom_item_costs')
      .select(
        'total_cost, raw_material_cost, process_cost, tooling_cost, packaging_logistics_cost, procured_parts_cost, direct_children_cost, is_stale',
      )
      .eq('bom_item_id', bomItemId)
      .single();

    const { data: children } = await this.databaseService
      .getClient(accessToken)
      .from('bom_items')
      .select('id')
      .eq('parent_item_id', bomItemId);

    const summary: BomItemCostSummaryDto = {
      bomItemId: item.id,
      name: item.name,
      itemType: item.item_type,
      totalCost: parseFloat(cost?.total_cost || '0'),
      rawMaterialCost: parseFloat(cost?.raw_material_cost || '0'),
      processCost: parseFloat(cost?.process_cost || '0'),
      toolingCost: parseFloat(cost?.tooling_cost || '0'),
      packagingLogisticsCost: parseFloat(cost?.packaging_logistics_cost || '0'),
      procuredPartsCost: parseFloat(cost?.procured_parts_cost || '0'),
      directChildrenCost: parseFloat(cost?.direct_children_cost || '0'),
      isStale: cost?.is_stale || false,
      childrenCount: children?.length || 0,
    };

    if (
      children &&
      children.length > 0 &&
      !above.has(bomItemId) &&
      above.size < MAX_BOM_TREE_DEPTH
    ) {
      const path = new Set([...above, bomItemId]);
      summary.children = await Promise.all(
        children.map((child) =>
          this.getCostHierarchy(child.id, userId, accessToken, path),
        ),
      );
    }

    return summary;
  }

  async getStaleCosts(userId: string, accessToken: string): Promise<BomItemCostDto[]> {
    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('bom_item_costs')
      .select('*')
      .eq('is_stale', true);

    if (error) {
      this.logger.error(
        `Error fetching stale costs: ${error.message}`,
        'BomItemCostService',
      );
      return [];
    }

    return (data || []).map((row) => this.transformToCamelCase(row) as BomItemCostDto);
  }
}
