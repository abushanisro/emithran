import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Logger } from '../../common/logger/logger.service';
import { DatabaseService } from '../../common/database/database.service';
import { declareCostRecordCurrency } from '../bom-items/costing/shared/core/persisted-currency-contract';
import {
  CreateProcuredPartsCostDto,
  UpdateProcuredPartsCostDto,
  QueryProcuredPartsCostsDto,
  ProcuredPartsCostResponseDto,
  ProcuredPartsCostListResponseDto,
} from './dto/procured-parts-cost.dto';
import { orIlikeContains } from '../../common/db/postgrest-filter';

@Injectable()
export class ProcuredPartsCostService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
  ) {}

  async findAll(
    query: QueryProcuredPartsCostsDto,
    userId: string,
    accessToken?: string,
  ): Promise<ProcuredPartsCostListResponseDto> {
    this.logger.log('Fetching procured parts costs', 'ProcuredPartsCostService');

    try {
      const page = query.page || 1;
      const limit = Math.min(query.limit || 10, 100);
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let queryBuilder = this.databaseService
        .getUserClient(accessToken)
        .from('procured_parts_cost_records')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);

      if (query.bomItemId) {
        queryBuilder = queryBuilder.eq('bom_item_id', query.bomItemId);
      }

      if (query.supplierName) {
        queryBuilder = queryBuilder.ilike('supplier_name', `%${query.supplierName}%`);
      }

      if (query.search) {
        queryBuilder = queryBuilder.or(
          orIlikeContains(['part_name', 'part_number'], query.search),
        );
      }

      if (query.isActive !== undefined) {
        queryBuilder = queryBuilder.eq('is_active', query.isActive);
      }

      const { data, error, count } = await queryBuilder;

      if (error) {
        this.logger.error(`Database error: ${error.message}`, 'ProcuredPartsCostService');
        throw new InternalServerErrorException('Failed to fetch procured parts costs');
      }

      return {
        items: data || [],
        total: count || 0,
        page,
        limit,
      };
    } catch (error) {
      this.logger.error(`Error in findAll: ${error.message}`, 'ProcuredPartsCostService');
      throw error;
    }
  }

  async findOne(
    id: string,
    userId: string,
    accessToken?: string,
  ): Promise<ProcuredPartsCostResponseDto> {
    this.logger.log(`Fetching procured part cost: ${id}`, 'ProcuredPartsCostService');

    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('procured_parts_cost_records')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) {
      throw new NotFoundException(`Procured part cost not found: ${id}`);
    }

    return data;
  }

  async create(
    dto: CreateProcuredPartsCostDto,
    userId: string,
    accessToken?: string,
    organizationId?: string,
  ): Promise<ProcuredPartsCostResponseDto> {
    this.logger.log('Creating procured part cost', 'ProcuredPartsCostService');

    try {
      const record = {
        bom_item_id: dto.bomItemId,
        user_id: userId,
        organization_id: organizationId ?? null,
        part_name: dto.partName,
        part_number: dto.partNumber,
        supplier_name: dto.supplierName,
        supplier_id: dto.supplierId,
        unit_cost: dto.unitCost,
        quantity: dto.quantity,
        scrap_percentage: dto.scrapPercentage || 0,
        defect_rate_percentage: dto.defectRatePercentage || 0,
        overhead_percentage: dto.overheadPercentage || 0,
        freight_cost: dto.freightCost || 0,
        duty_cost: dto.dutyCost || 0,
        moq: dto.moq,
        lead_time_days: dto.leadTimeDays,
        ...declareCostRecordCurrency({
          declaredCurrency: dto.currency,
          storedCurrencyFallback: 'USD',
        }),
        cost_breakdown: dto.costBreakdown || {},
        notes: dto.notes,
        is_active: dto.isActive !== undefined ? dto.isActive : true,
      };

      const { data, error } = await this.databaseService
        .getUserClient(accessToken)
        .from('procured_parts_cost_records')
        .insert(record)
        .select()
        .single();

      if (error) {
        this.logger.error(`Insert error: ${error.message}`, 'ProcuredPartsCostService');
        throw new InternalServerErrorException('Failed to create procured part cost');
      }

      this.logger.log(`Created cost record: ${data.id}`, 'ProcuredPartsCostService');
      return data;
    } catch (error) {
      this.logger.error(`Error creating: ${error.message}`, 'ProcuredPartsCostService');
      throw error;
    }
  }

  async update(
    id: string,
    dto: UpdateProcuredPartsCostDto,
    userId: string,
    accessToken?: string,
  ): Promise<ProcuredPartsCostResponseDto> {
    this.logger.log(`Updating procured part cost: ${id}`, 'ProcuredPartsCostService');

    await this.findOne(id, userId, accessToken);

    const updateData: any = {};

    if (dto.partName !== undefined) updateData.part_name = dto.partName;
    if (dto.partNumber !== undefined) updateData.part_number = dto.partNumber;
    if (dto.supplierName !== undefined) updateData.supplier_name = dto.supplierName;
    if (dto.supplierId !== undefined) updateData.supplier_id = dto.supplierId;
    if (dto.unitCost !== undefined) updateData.unit_cost = dto.unitCost;
    if (dto.quantity !== undefined) updateData.quantity = dto.quantity;
    if (dto.scrapPercentage !== undefined)
      updateData.scrap_percentage = dto.scrapPercentage;
    if (dto.defectRatePercentage !== undefined)
      updateData.defect_rate_percentage = dto.defectRatePercentage;
    if (dto.overheadPercentage !== undefined)
      updateData.overhead_percentage = dto.overheadPercentage;
    if (dto.freightCost !== undefined) updateData.freight_cost = dto.freightCost;
    if (dto.dutyCost !== undefined) updateData.duty_cost = dto.dutyCost;
    if (dto.moq !== undefined) updateData.moq = dto.moq;
    if (dto.leadTimeDays !== undefined) updateData.lead_time_days = dto.leadTimeDays;
    if (dto.currency !== undefined) {
      Object.assign(
        updateData,
        declareCostRecordCurrency({
          declaredCurrency: dto.currency,
          storedCurrencyFallback: dto.currency,
        }),
      );
    }
    if (dto.costBreakdown !== undefined) updateData.cost_breakdown = dto.costBreakdown;
    if (dto.notes !== undefined) updateData.notes = dto.notes;
    if (dto.isActive !== undefined) updateData.is_active = dto.isActive;

    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('procured_parts_cost_records')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      this.logger.error(`Update error: ${error.message}`, 'ProcuredPartsCostService');
      throw new InternalServerErrorException('Failed to update procured part cost');
    }

    return data;
  }

  async delete(
    id: string,
    userId: string,
    accessToken?: string,
  ): Promise<{ message: string }> {
    this.logger.log(`Deleting procured part cost: ${id}`, 'ProcuredPartsCostService');

    await this.findOne(id, userId, accessToken);

    const { error } = await this.databaseService
      .getUserClient(accessToken)
      .from('procured_parts_cost_records')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(`Delete error: ${error.message}`, 'ProcuredPartsCostService');
      throw new InternalServerErrorException('Failed to delete procured part cost');
    }

    return { message: 'Procured part cost deleted successfully' };
  }
}
