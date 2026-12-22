import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  Logger,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { UuidValidator } from '@/common/validators/uuid.validator';
import { DatabaseService } from '@/common/database/database.service';
import {
  CreateProductionLotDto,
  UpdateProductionLotDto,
  ProductionLotResponseDto,
} from './dto/production-lot.dto';
import {
  CreateLotVendorAssignmentDto,
  UpdateLotVendorAssignmentDto,
  BulkVendorAssignmentDto,
} from './dto/vendor-assignment.dto';
import {
  CreateProductionProcessDto,
  CreateProcessSubtaskDto,
  UpdateProcessSubtaskDto,
} from './dto/production-process.dto';
import {
  CreateDailyProductionEntryDto,
  UpdateDailyProductionEntryDto,
  DailyProductionEntryResponseDto,
} from './dto/daily-production.dto';

@Injectable()
export class ProductionPlanningService {
  private readonly logger = new Logger(ProductionPlanningService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  async createProductionLot(
    createDto: CreateProductionLotDto,
    userId: string,
  ): Promise<ProductionLotResponseDto> {
    const database = this.databaseService.getUserClient();

    const { data: bomCheck } = await database
      .from('boms')
      .select('id, user_id')
      .eq('id', createDto.bomId)
      .eq('user_id', userId)
      .single();

    if (!bomCheck) {
      throw new NotFoundException(
        'The specified BOM was not found or you do not have permission to access it. Please verify the BOM ID and try again.',
      );
    }

    const { data: existingLot } = await database
      .from('production_lots')
      .select('id')
      .eq('lot_number', createDto.lotNumber)
      .single();

    if (existingLot) {
      throw new ConflictException(
        `Production lot number '${createDto.lotNumber}' already exists. Please choose a different lot number.`,
      );
    }

    const totalEstimatedCost = await this.calculateEstimatedLotCost(
      createDto.bomId,
      createDto.productionQuantity,
    );

    const { data: lotData, error } = await database
      .from('production_lots')
      .insert({
        bom_id: createDto.bomId,
        lot_number: createDto.lotNumber,
        production_quantity: createDto.productionQuantity,
        planned_start_date: createDto.plannedStartDate,
        planned_end_date: createDto.plannedEndDate,
        priority: createDto.priority,
        lot_type: createDto.lotType,
        total_estimated_cost: totalEstimatedCost,
        remarks: createDto.remarks,
        created_by: userId,
      })
      .select('*')
      .single();

    if (error) {
      this.logger.error(`Error creating production lot: ${error.message}`);

      if (error.message.includes('violates foreign key constraint')) {
        if (error.message.includes('bom_id')) {
          throw new BadRequestException(
            'The specified BOM does not exist or has been deleted.',
          );
        }
        if (error.message.includes('created_by')) {
          throw new BadRequestException(
            'User account is not valid. Please log in again.',
          );
        }
      }

      if (error.message.includes('violates check constraint')) {
        if (error.message.includes('production_quantity_positive')) {
          throw new BadRequestException('Production quantity must be greater than zero.');
        }
        if (error.message.includes('planned_dates_valid')) {
          throw new BadRequestException(
            'Planned end date must be after the planned start date.',
          );
        }
        if (error.message.includes('lot_type_check')) {
          throw new BadRequestException(
            'Invalid lot type. Must be one of: standard, prototype, rework, urgent.',
          );
        }
      }

      if (
        error.message.includes('duplicate key') &&
        error.message.includes('lot_number')
      ) {
        throw new ConflictException(
          `Production lot number '${createDto.lotNumber}' already exists. Please choose a different lot number.`,
        );
      }

      throw new InternalServerErrorException(
        'Failed to create production lot. Please check your input and try again.',
      );
    }

    if (createDto.selectedBomItemIds && createDto.selectedBomItemIds.length > 0) {
      this.logger.log(
        `Creating lot with ${createDto.selectedBomItemIds.length} selected BOM items: ${createDto.selectedBomItemIds.join(', ')}`,
      );

      const lotBomItems = createDto.selectedBomItemIds.map((itemId) => ({
        production_lot_id: lotData.id,
        bom_item_id: itemId,
      }));

      const { error: itemsError } = await database
        .from('production_lot_bom_items')
        .insert(lotBomItems);

      if (itemsError) {
        this.logger.error(
          `Failed to insert selected BOM items: ${itemsError.message}`,
          itemsError,
        );
        await database.from('production_lots').delete().eq('id', lotData.id);
        if (
          itemsError.message.includes('schema cache') ||
          itemsError.message.includes('does not exist')
        ) {
          throw new InternalServerErrorException(
            'Production lot BOM item selection is unavailable: the production_lot_bom_items table is missing. The lot was not created.',
          );
        }
        throw new BadRequestException(
          `Failed to associate BOM items: ${itemsError.message}`,
        );
      } else {
        this.logger.log(
          `Successfully associated ${createDto.selectedBomItemIds.length} BOM items with lot ${lotData.id}`,
        );
      }
    } else {
      this.logger.warn(
        `No BOM items selected for lot ${lotData.id} - will show all BOM items as fallback`,
      );
    }

    await this.createDefaultProcessesForLot(
      lotData.id,
      createDto.plannedStartDate,
      createDto.plannedEndDate,
    );

    let data, fetchError;
    try {
      const result = await database
        .from('production_lots')
        .select(
          `
          *,
          bom:boms(
            id, 
            name,
            items:bom_items(
              id,
              name,
              part_number,
              description,
              quantity,
              unit,
              item_type,
              material,
              material_grade,
              unit_cost,
              total_cost_inr,
              make_buy
            )
          )
        `,
        )
        .eq('id', lotData.id)
        .single();

      data = result.data;
      fetchError = result.error;
    } catch (relationshipError) {
      this.logger.warn(
        'Failed to fetch with relationships, falling back to basic query',
        relationshipError,
      );

      const fallbackResult = await database
        .from('production_lots')
        .select(
          `
          *,
          bom:boms(
            id, 
            name
          )
        `,
        )
        .eq('id', lotData.id)
        .single();

      data = fallbackResult.data;
      fetchError = fallbackResult.error;

      if (data && data.bom) {
        const { data: bomItems } = await database
          .from('bom_items')
          .select(
            `
            id,
            name,
            part_number,
            description,
            quantity,
            unit,
            item_type,
            material,
            material_grade,
            unit_cost,
            total_cost_inr,
            make_buy
          `,
          )
          .eq('bom_id', data.bom.id)
          .order('level_in_bom', { ascending: true });

        if (bomItems) {
          data.bom.items = bomItems;
        }
      }
    }

    if (fetchError) {
      throw new BadRequestException(
        `Failed to fetch production lot: ${fetchError.message}`,
      );
    }

    return this.mapToProductionLotResponse(data);
  }

  async getProductionLots(
    userId: string,
    filters: { status?: string; bomId?: string; priority?: string; projectId?: string },
  ): Promise<ProductionLotResponseDto[]> {
    const database = this.databaseService.getUserClient();

    let data, error;
    try {
      let query = database
        .from('production_lots')
        .select(
          `
          *,
          bom:boms(
            id, 
            name,
            items:bom_items(
              id,
              name,
              part_number,
              description,
              quantity,
              unit,
              item_type,
              material,
              material_grade,
              unit_cost,
              total_cost_inr,
              make_buy
            )
          )
        `,
        )
        .eq('boms.user_id', userId)
        .order('created_at', { ascending: false });

      if (filters.status) {
        query = query.eq('status', filters.status);
      }
      if (filters.bomId) {
        query = query.eq('bom_id', filters.bomId);
      }
      if (filters.priority) {
        query = query.eq('priority', filters.priority);
      }
      if (filters.projectId) {
        query = query.eq('boms.project_id', filters.projectId);
      }

      const result = await query;
      data = result.data;
      error = result.error;
    } catch (relationshipError) {
      this.logger.warn(
        'Failed to fetch lots with relationships, using fallback',
        relationshipError,
      );

      let fallbackQuery = database
        .from('production_lots')
        .select(
          `
          *,
          bom:boms(
            id,
            name
          )
        `,
        )
        .eq('boms.user_id', userId)
        .order('created_at', { ascending: false });

      if (filters.status) {
        fallbackQuery = fallbackQuery.eq('status', filters.status);
      }
      if (filters.bomId) {
        fallbackQuery = fallbackQuery.eq('bom_id', filters.bomId);
      }
      if (filters.priority) {
        fallbackQuery = fallbackQuery.eq('priority', filters.priority);
      }
      if (filters.projectId) {
        fallbackQuery = fallbackQuery.eq('boms.project_id', filters.projectId);
      }

      const fallbackResult = await fallbackQuery;
      data = fallbackResult.data;
      error = fallbackResult.error;

      if (data && data.length > 0) {
        for (const lot of data) {
          if (lot.bom) {
            const { data: bomItems } = await database
              .from('bom_items')
              .select(
                `
                id,
                name,
                part_number,
                description,
                quantity,
                unit,
                item_type,
                material,
                material_grade,
                unit_cost,
                total_cost_inr,
                make_buy
              `,
              )
              .eq('bom_id', lot.bom.id)
              .order('level_in_bom', { ascending: true });

            if (bomItems) {
              lot.bom.items = bomItems;
            }
          }
        }
      }
    }

    if (error) {
      throw new BadRequestException(`Failed to get production lots: ${error.message}`);
    }

    return (data || []).map((lot) => this.mapToProductionLotResponse(lot));
  }

  async getProductionLotById(
    id: string,
    userId: string,
  ): Promise<ProductionLotResponseDto> {
    UuidValidator.validateUuid(id, 'Production lot ID');
    UuidValidator.validateUuid(userId, 'User ID');

    const database = this.databaseService.getUserClient();

    const { data: lotData, error: lotError } = await database
      .from('production_lots')
      .select('*')
      .eq('id', id)
      .eq('created_by', userId)
      .single();

    if (lotError) {
      this.logger.error('Database error fetching production lot', {
        error: lotError.message,
        lotId: id,
        userId,
      });
      throw new InternalServerErrorException('Failed to fetch production lot');
    }

    if (!lotData) {
      this.logger.warn('Production lot not found', { lotId: id, userId });
      throw new NotFoundException(
        `Production lot with ID ${id} not found or access denied`,
      );
    }

    const { data: bomData } = await database
      .from('boms')
      .select(
        `
        id, 
        name
      `,
      )
      .eq('id', lotData.bom_id)
      .single();

    let selectedBomItems: any[] = [];
    try {
      const { data: selectedBomItemsRaw, error: bomItemsError } = await database
        .from('production_lot_bom_items')
        .select('bom_item_id')
        .eq('production_lot_id', id);

      if (bomItemsError) {
        this.logger.warn(
          `production_lot_bom_items table issue: ${bomItemsError.message}`,
        );
      } else if (selectedBomItemsRaw && selectedBomItemsRaw.length > 0) {
        const bomItemIds = selectedBomItemsRaw.map((item) => item.bom_item_id);
        const { data: bomItemDetails } = await database
          .from('bom_items')
          .select(
            `
            id,
            name,
            part_number,
            description,
            quantity,
            unit,
            item_type,
            material,
            material_grade,
            unit_cost,
            total_cost_inr,
            make_buy
          `,
          )
          .in('id', bomItemIds);

        selectedBomItems =
          bomItemDetails?.map((item: any) => ({
            bom_item_id: item.id,
            bom_item: item,
          })) || [];
      }
    } catch (error) {
      this.logger.warn(
        `Failed to fetch selected BOM items: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const data = {
      ...lotData,
      bom: bomData,
      selected_bom_items: selectedBomItems,
    };

    this.logger.log(
      `Successfully fetched lot ${id} with ${selectedBomItems.length} selected BOM items`,
    );

    return this.mapToProductionLotResponse({
      ...data,
      processes: [],
      vendor_assignments: [],
    });
  }

  async getProductionLotBomItems(id: string, userId: string): Promise<any[]> {
    UuidValidator.validateUuid(id, 'Production lot ID');
    UuidValidator.validateUuid(userId, 'User ID');

    const database = this.databaseService.getUserClient();

    const { data: lot, error: lotError } = await database
      .from('production_lots')
      .select('bom_id, created_by')
      .eq('id', id)
      .single();

    if (lotError || !lot) {
      throw new NotFoundException('Production lot not found');
    }

    const bomItemSelect = `
      id,
      name,
      part_number,
      description,
      quantity,
      unit,
      item_type,
      material,
      material_grade,
      unit_cost,
      make_buy
    `;

    let data: any[] | null = null;

    const { data: approvedInspection } = await database
      .from('quality_inspections')
      .select('id')
      .eq('lot_id', id)
      .eq('status', 'approved')
      .limit(1)
      .single();

    if (approvedInspection) {
      const { data: approvedItems } = await database
        .from('quality_approved_items')
        .select('bom_item_id')
        .eq('inspection_id', approvedInspection.id)
        .not('bom_item_id', 'is', null);

      const approvedIds = (approvedItems || []).map((r: any) => r.bom_item_id);
      if (approvedIds.length > 0) {
        const { data: approvedBomData, error: appError } = await database
          .from('bom_items')
          .select(bomItemSelect)
          .in('id', approvedIds);
        if (!appError && approvedBomData && approvedBomData.length > 0) {
          data = approvedBomData;
        }
      }
    }

    if (!data || data.length === 0) {
      const { data: selectedRaw, error: selError } = await database
        .from('production_lot_bom_items')
        .select('*')
        .eq('production_lot_id', id);

      if (!selError && selectedRaw && selectedRaw.length > 0) {
        const ids = selectedRaw.map((r: any) => r.bom_item_id).filter(Boolean);
        if (ids.length > 0) {
          const { data: selBomData, error: selBomError } = await database
            .from('bom_items')
            .select(bomItemSelect)
            .in('id', ids);
          if (!selBomError && selBomData && selBomData.length > 0) {
            data = selBomData;
          }
        }
        if (!data || data.length === 0) {
          data = selectedRaw.map((r: any) => ({
            id: r.bom_item_id || r.id,
            name: r.name || r.description || r.part_number || 'BOM Item',
            part_number: r.part_number || 'N/A',
            description: r.description || r.name || '',
            quantity: r.quantity || 1,
            unit: r.unit || 'pcs',
            item_type: r.item_type || 'part',
            material: r.material || '',
            material_grade: r.material_grade || '',
            unit_cost: r.unit_cost || 0,
            make_buy: r.make_buy || 'make',
          }));
        }
      }
    }

    if (!data || data.length === 0) {
      if (lot.bom_id) {
        const { data: allBomData, error: allBomError } = await database
          .from('bom_items')
          .select(bomItemSelect)
          .eq('bom_id', lot.bom_id)
          .order('level_in_bom', { ascending: true });
        if (!allBomError && allBomData) {
          data = allBomData;
        }
      }
    }

    if (!data || data.length === 0) {
      const { data: lvaRaw } = await database
        .from('lot_vendor_assignments')
        .select('bom_item_id')
        .eq('production_lot_id', id);

      if (lvaRaw && lvaRaw.length > 0) {
        const ids = lvaRaw.map((r: any) => r.bom_item_id).filter(Boolean);
        if (ids.length > 0) {
          const { data: lvaBomData } = await database
            .from('bom_items')
            .select(bomItemSelect)
            .in('id', ids);
          if (lvaBomData && lvaBomData.length > 0) {
            data = lvaBomData;
          }
        }
      }
    }

    if (!data || data.length === 0) {
      const { data: fallbackBomItems } = await database
        .from('bom_items')
        .select(bomItemSelect)
        .limit(20);
      if (fallbackBomItems && fallbackBomItems.length > 0) {
        data = fallbackBomItems;
      }
    }

    return data || [];
  }

  async getProductionLotVendorAssignments(lotId: string, userId: string): Promise<any[]> {
    UuidValidator.validateUuid(lotId, 'Production lot ID');
    UuidValidator.validateUuid(userId, 'User ID');

    const database = this.databaseService.getUserClient();

    const { data: lot, error: lotError } = await database
      .from('production_lots')
      .select('id')
      .eq('id', lotId)
      .eq('created_by', userId)
      .single();

    if (lotError || !lot) {
      throw new NotFoundException('Production lot not found or access denied');
    }

    const { data, error } = await database
      .from('lot_vendor_assignments')
      .select(
        `
        id,
        bom_item_id,
        vendor_id,
        required_quantity,
        unit_cost,
        total_cost,
        delivery_status,
        expected_delivery_date,
        actual_delivery_date,
        quality_status,
        remarks,
        created_at,
        updated_at
      `,
      )
      .eq('production_lot_id', lotId);

    if (error) {
      this.logger.error('Failed to fetch vendor assignments for production lot', {
        error: error.message,
        lotId,
      });
      throw new InternalServerErrorException('Failed to fetch vendor assignments');
    }

    const enrichedAssignments = [];
    for (const assignment of data || []) {
      try {
        const { data: vendor } = await database
          .from('vendors')
          .select('id, name, company_email, contact_person')
          .eq('id', assignment.vendor_id)
          .single();

        const { data: bomItem } = await database
          .from('bom_items')
          .select('id, name, part_number, description')
          .eq('id', assignment.bom_item_id)
          .single();

        enrichedAssignments.push({
          ...assignment,
          vendor,
          bom_item: bomItem,
        });
      } catch (enrichError) {
        this.logger.warn('Failed to enrich vendor assignment', {
          assignmentId: assignment.id,
          error: enrichError instanceof Error ? enrichError.message : String(enrichError),
        });
        enrichedAssignments.push(assignment);
      }
    }

    return enrichedAssignments;
  }

  async updateProductionLot(
    id: string,
    updateDto: UpdateProductionLotDto,
    userId: string,
  ): Promise<ProductionLotResponseDto> {
    const database = this.databaseService.getUserClient();

    const { data: existingLot } = await database
      .from('production_lots')
      .select('id, status, boms!inner(user_id)')
      .eq('id', id)
      .eq('boms.user_id', userId)
      .single();

    if (!existingLot) {
      throw new NotFoundException('Production lot not found');
    }

    if (updateDto.status !== undefined) {
      this.validateStatusTransition(existingLot.status, updateDto.status);
    }

    const updateData: any = { updated_at: new Date().toISOString() };

    if (updateDto.lotNumber !== undefined) updateData.lot_number = updateDto.lotNumber;
    if (updateDto.productionQuantity !== undefined)
      updateData.production_quantity = updateDto.productionQuantity;
    if (updateDto.status !== undefined) updateData.status = updateDto.status;
    if (updateDto.plannedStartDate !== undefined)
      updateData.planned_start_date = updateDto.plannedStartDate;
    if (updateDto.plannedEndDate !== undefined)
      updateData.planned_end_date = updateDto.plannedEndDate;
    if (updateDto.actualStartDate !== undefined)
      updateData.actual_start_date = updateDto.actualStartDate;
    if (updateDto.actualEndDate !== undefined)
      updateData.actual_end_date = updateDto.actualEndDate;

    const { data, error } = await database
      .from('production_lots')
      .update(updateData)
      .eq('id', id)
      .select(
        `
        *,
        bom:boms(id, name)
      `,
      )
      .single();

    if (error) {
      throw new BadRequestException(`Failed to update production lot: ${error.message}`);
    }

    return this.mapToProductionLotResponse(data);
  }

  async deleteProductionLot(id: string, userId: string): Promise<void> {
    const database = this.databaseService.getUserClient();

    const { data: existingLot } = await database
      .from('production_lots')
      .select('id, boms!inner(user_id)')
      .eq('id', id)
      .eq('boms.user_id', userId)
      .single();

    if (!existingLot) {
      throw new NotFoundException('Production lot not found');
    }

    const { error } = await database.from('production_lots').delete().eq('id', id);

    if (error) {
      throw new BadRequestException(`Failed to delete production lot: ${error.message}`);
    }
  }

  private async enrichVendorAssignment(assignment: any, database: any): Promise<any> {
    if (!assignment) return assignment;
    let vendor = null;
    let bomItem = null;

    if (assignment.vendor_id) {
      try {
        const { data: v } = await database
          .from('vendors')
          .select('id, name, company_email, contact_person')
          .eq('id', assignment.vendor_id)
          .single();
        vendor = v || null;
      } catch (e) {}
    }

    if (assignment.bom_item_id) {
      try {
        let { data: b } = await database
          .from('bom_items')
          .select('id, name, part_number, description')
          .eq('id', assignment.bom_item_id)
          .single();
        if (!b) {
          const { data: plb } = await database
            .from('production_lot_bom_items')
            .select('id, name, part_number, description')
            .eq('id', assignment.bom_item_id)
            .single();
          if (plb) {
            b = {
              id: plb.id,
              name: plb.name || plb.description,
              part_number: plb.part_number,
              description: plb.description,
            };
          }
        }
        bomItem = b || null;
      } catch (e) {}
    }

    return {
      ...assignment,
      vendor,
      bom_item: bomItem,
    };
  }

  private async enrichVendorAssignmentsList(
    assignments: any[],
    database: any,
  ): Promise<any[]> {
    if (!assignments || !Array.isArray(assignments)) return [];
    return Promise.all(assignments.map((a) => this.enrichVendorAssignment(a, database)));
  }

  async createVendorAssignment(
    createDto: CreateLotVendorAssignmentDto,
    userId: string,
  ): Promise<any> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(createDto.productionLotId, userId);

    const totalCost = createDto.unitCost
      ? createDto.requiredQuantity * createDto.unitCost
      : 0;

    const { data: existingAssignment } = await database
      .from('lot_vendor_assignments')
      .select('id')
      .eq('production_lot_id', createDto.productionLotId)
      .eq('bom_item_id', createDto.bomItemId)
      .eq('vendor_id', createDto.vendorId)
      .single();

    if (existingAssignment) {
      throw new BadRequestException(
        'Vendor assignment already exists for this BOM item and vendor. Please update the existing assignment instead.',
      );
    }

    const { data, error } = await database
      .from('lot_vendor_assignments')
      .insert({
        production_lot_id: createDto.productionLotId,
        bom_item_id: createDto.bomItemId,
        vendor_id: createDto.vendorId,
        required_quantity: createDto.requiredQuantity,
        unit_cost: createDto.unitCost || 0,
        total_cost: totalCost,
        expected_delivery_date: createDto.expectedDeliveryDate,
        remarks: createDto.remarks,
      })
      .select('*')
      .single();

    if (error) {
      throw new BadRequestException(
        `Failed to create vendor assignment: ${error.message}`,
      );
    }

    return this.enrichVendorAssignment(data, database);
  }

  async bulkCreateVendorAssignments(
    bulkDto: BulkVendorAssignmentDto,
    userId: string,
  ): Promise<any[]> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(bulkDto.productionLotId, userId);

    const assignments = bulkDto.assignments.map((assignment) => ({
      production_lot_id: bulkDto.productionLotId,
      bom_item_id: assignment.bomItemId,
      vendor_id: assignment.vendorId,
      required_quantity: assignment.requiredQuantity,
      unit_cost: assignment.unitCost || 0,
      total_cost: assignment.unitCost
        ? assignment.requiredQuantity * assignment.unitCost
        : 0,
      expected_delivery_date: assignment.expectedDeliveryDate,
      remarks: assignment.remarks,
    }));

    const { data, error } = await database
      .from('lot_vendor_assignments')
      .insert(assignments)
      .select('*');

    if (error) {
      throw new BadRequestException(
        `Failed to create vendor assignments: ${error.message}`,
      );
    }

    return this.enrichVendorAssignmentsList(data || [], database);
  }

  async getVendorAssignments(lotId: string, userId: string): Promise<any[]> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(lotId, userId);

    const { data, error } = await database
      .from('lot_vendor_assignments')
      .select('*')
      .eq('production_lot_id', lotId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new BadRequestException(`Failed to get vendor assignments: ${error.message}`);
    }

    return this.enrichVendorAssignmentsList(data || [], database);
  }

  async updateVendorAssignment(
    id: string,
    updateDto: UpdateLotVendorAssignmentDto,
    userId: string,
  ): Promise<any> {
    const database = this.databaseService.getUserClient();

    const { data: assignment } = await database
      .from('lot_vendor_assignments')
      .select('production_lot_id')
      .eq('id', id)
      .single();

    if (!assignment) {
      throw new NotFoundException('Vendor assignment not found');
    }

    await this.verifyLotOwnership(assignment.production_lot_id, userId);

    let updateData: any = {};
    if (updateDto.requiredQuantity !== undefined)
      updateData.required_quantity = updateDto.requiredQuantity;
    if (updateDto.unitCost !== undefined) updateData.unit_cost = updateDto.unitCost;
    if (updateDto.deliveryStatus !== undefined)
      updateData.delivery_status = updateDto.deliveryStatus;
    if (updateDto.expectedDeliveryDate !== undefined)
      updateData.expected_delivery_date = updateDto.expectedDeliveryDate;
    if (updateDto.actualDeliveryDate !== undefined)
      updateData.actual_delivery_date = updateDto.actualDeliveryDate;
    if (updateDto.qualityStatus !== undefined)
      updateData.quality_status = updateDto.qualityStatus;
    if (updateDto.remarks !== undefined) updateData.remarks = updateDto.remarks;

    if (updateDto.unitCost !== undefined || updateDto.requiredQuantity !== undefined) {
      const { data: currentAssignment } = await database
        .from('lot_vendor_assignments')
        .select('unit_cost, required_quantity')
        .eq('id', id)
        .single();

      const unitCost = updateDto.unitCost ?? currentAssignment?.unit_cost ?? 0;
      const quantity =
        updateDto.requiredQuantity ?? currentAssignment?.required_quantity ?? 0;
      updateData.total_cost = unitCost * quantity;
    }

    const { data, error } = await database
      .from('lot_vendor_assignments')
      .update(updateData)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      throw new BadRequestException(
        `Failed to update vendor assignment: ${error.message}`,
      );
    }

    return this.enrichVendorAssignment(data, database);
  }

  async deleteVendorAssignment(id: string, userId: string): Promise<void> {
    const database = this.databaseService.getUserClient();

    const { data: assignment } = await database
      .from('lot_vendor_assignments')
      .select('production_lot_id')
      .eq('id', id)
      .single();

    if (!assignment) {
      throw new NotFoundException('Vendor assignment not found');
    }

    await this.verifyLotOwnership(assignment.production_lot_id, userId);

    const { error } = await database.from('lot_vendor_assignments').delete().eq('id', id);

    if (error) {
      throw new BadRequestException(
        `Failed to delete vendor assignment: ${error.message}`,
      );
    }
  }

  async createProductionProcess(
    createDto: CreateProductionProcessDto,
    userId: string,
  ): Promise<any> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(createDto.production_lot_id, userId);

    const { data: existingProcesses } = await database
      .from('production_processes')
      .select('process_sequence')
      .eq('production_lot_id', createDto.production_lot_id)
      .order('process_sequence', { ascending: false })
      .limit(1);

    const nextSequence =
      existingProcesses && existingProcesses.length > 0
        ? (existingProcesses[0].process_sequence || 0) + 1
        : 1;

    const { data, error } = await database
      .from('production_processes')
      .insert({
        production_lot_id: createDto.production_lot_id,
        process_id: createDto.process_id,
        process_sequence: nextSequence,
        process_name: createDto.process_name,
        description: createDto.description,
        assigned_department: createDto.assigned_department,
        responsible_person: createDto.responsible_person,
        machine_allocation: createDto.machineAllocation
          ? JSON.stringify(createDto.machineAllocation)
          : null,
        depends_on_process_id: createDto.dependsOnProcessId,
        quality_check_required: createDto.qualityCheckRequired,
        remarks: createDto.remarks,
      })
      .select('*')
      .single();

    if (error) {
      throw new BadRequestException(
        `Failed to create production process: ${error.message}`,
      );
    }

    return data;
  }

  async getProductionProcesses(
    lotId: string,
    userId: string,
    filters: { status?: string },
  ): Promise<any[]> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(lotId, userId);

    let query = database
      .from('production_processes')
      .select(
        `
        *,
        subtasks:process_subtasks(
          *,
          bom_requirements:subtask_bom_requirements(
            id,
            bom_item_id,
            required_quantity,
            unit,
            requirement_status,
            bom_item:bom_items(
              id,
              part_number,
              name,
              description
            )
          )
        )
      `,
      )
      .eq('production_lot_id', lotId)
      .order('process_sequence', { ascending: true });

    if (filters.status) {
      query = query.eq('status', filters.status);
    }

    const { data, error } = await query;

    if (error) {
      throw new BadRequestException(
        `Failed to get production processes: ${error.message}`,
      );
    }

    return data;
  }

  async createProcessSubtask(
    createDto: CreateProcessSubtaskDto,
    userId: string,
  ): Promise<any> {
    const database = this.databaseService.getUserClient();

    await this.verifyProcessOwnership(createDto.productionProcessId, userId);

    let taskSequence = createDto.taskSequence;
    if (!taskSequence) {
      const { data: existing } = await database
        .from('process_subtasks')
        .select('task_sequence')
        .eq('production_process_id', createDto.productionProcessId)
        .order('task_sequence', { ascending: false })
        .limit(1);
      taskSequence = ((existing?.[0]?.task_sequence as number) || 0) + 1;
    }

    const { data: subtask, error } = await database
      .from('process_subtasks')
      .insert({
        production_process_id: createDto.productionProcessId,
        task_name: createDto.taskName,
        description: createDto.description || null,
        task_sequence: taskSequence,
        estimated_duration_hours: createDto.estimatedHours || null,
        assigned_operator: createDto.assignedOperator || null,
        operator_name: createDto.assignedOperator || null,
        planned_start_date: createDto.plannedStartDate || null,
        planned_end_date: createDto.plannedEndDate || null,
        status: 'PENDING',
        created_by: userId,
      })
      .select('*')
      .single();

    if (error) {
      throw new BadRequestException(`Failed to create process subtask: ${error.message}`);
    }

    const bomParts = (createDto.bomParts || []).filter(
      (part) =>
        part?.bom_item_id &&
        typeof part.required_quantity === 'number' &&
        part.required_quantity > 0 &&
        part.unit,
    );

    if (bomParts.length > 0) {
      const { error: bomError } = await database.from('subtask_bom_requirements').insert(
        bomParts.map((part) => ({
          subtask_id: subtask.id,
          bom_item_id: part.bom_item_id,
          required_quantity: part.required_quantity,
          unit: part.unit,
          requirement_status: 'PENDING',
          created_by: userId,
        })),
      );

      if (bomError) {
        this.logger.error(
          `Failed to insert subtask BOM requirements: ${bomError.message}`,
          bomError,
        );
        await database.from('process_subtasks').delete().eq('id', subtask.id);
        throw new BadRequestException(
          `Failed to save the subtask's BOM requirements: ${bomError.message}. The subtask was not created.`,
        );
      }
    }

    return subtask;
  }

  async updateProcessSubtask(
    id: string,
    updateDto: UpdateProcessSubtaskDto,
    userId: string,
  ): Promise<any> {
    const database = this.databaseService.getUserClient();

    const { data: subtask } = await database
      .from('process_subtasks')
      .select('production_process_id')
      .eq('id', id)
      .single();

    if (!subtask) {
      throw new NotFoundException('Process subtask not found');
    }

    await this.verifyProcessOwnership(subtask.production_process_id, userId);

    const updateData: Record<string, any> = {};
    if (updateDto.taskName !== undefined) updateData.task_name = updateDto.taskName;
    if (updateDto.description !== undefined)
      updateData.description = updateDto.description;
    if (updateDto.taskSequence !== undefined)
      updateData.task_sequence = updateDto.taskSequence;
    if (updateDto.estimatedHours !== undefined)
      updateData.estimated_duration_hours = updateDto.estimatedHours;
    if (updateDto.actualHours !== undefined)
      updateData.actual_duration_hours = updateDto.actualHours;
    if (updateDto.assignedOperator !== undefined)
      updateData.assigned_operator = updateDto.assignedOperator;
    if (updateDto.skillRequirement !== undefined)
      updateData.skill_requirement = updateDto.skillRequirement;
    if (updateDto.status !== undefined) updateData.status = updateDto.status;
    if (updateDto.remarks !== undefined) updateData.notes = updateDto.remarks;

    const { data, error } = await database
      .from('process_subtasks')
      .update(updateData)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      throw new BadRequestException(`Failed to update process subtask: ${error.message}`);
    }

    return data;
  }

  async deleteProcessSubtask(id: string, userId: string): Promise<void> {
    const database = this.databaseService.getUserClient();

    const { data: subtask } = await database
      .from('process_subtasks')
      .select('production_process_id')
      .eq('id', id)
      .single();

    if (!subtask) {
      throw new NotFoundException('Process subtask not found');
    }

    await this.verifyProcessOwnership(subtask.production_process_id, userId);

    const { error } = await database.from('process_subtasks').delete().eq('id', id);

    if (error) {
      throw new BadRequestException(`Failed to delete process subtask: ${error.message}`);
    }
  }

  async createDailyProductionEntry(
    createDto: CreateDailyProductionEntryDto,
    userId: string,
  ): Promise<DailyProductionEntryResponseDto> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(createDto.productionLotId, userId);

    const efficiencyPercentage = createDto.plannedQuantity
      ? Math.round((createDto.actualQuantity / createDto.plannedQuantity) * 100)
      : 0;

    const { data, error } = await database
      .from('daily_production_entries')
      .insert({
        production_lot_id: createDto.productionLotId,
        production_process_id: createDto.productionProcessId,
        entry_date: createDto.entryDate,
        entry_type: createDto.entryType,
        planned_quantity: createDto.plannedQuantity,
        actual_quantity: createDto.actualQuantity,
        rejected_quantity: createDto.rejectedQuantity,
        rework_quantity: createDto.reworkQuantity,
        downtime_hours: createDto.downtimeHours,
        downtime_reason: createDto.downtimeReason,
        shift: createDto.shift,
        operators_count: createDto.operatorsCount,
        supervisor: createDto.supervisor,
        remarks: createDto.remarks,
        issues_encountered: createDto.issuesEncountered,
        efficiency_percentage: efficiencyPercentage,
        entered_by: userId,
      })
      .select(
        `
        *,
        production_lot:production_lots(id, lot_number, production_quantity),
        production_process:production_processes(id, process_name, status)
      `,
      )
      .single();

    if (error) {
      throw new BadRequestException(
        `Failed to create daily production entry: ${error.message}`,
      );
    }

    return data;
  }

  async getDailyProductionEntries(
    lotId: string,
    userId: string,
    filters: { startDate?: string; endDate?: string; entryType?: string },
  ): Promise<DailyProductionEntryResponseDto[]> {
    const database = this.databaseService.getUserClient();

    await this.verifyLotOwnership(lotId, userId);

    let query = database
      .from('daily_production_entries')
      .select(
        `
        *,
        production_lot:production_lots(id, lot_number, production_quantity),
        production_process:production_processes(id, process_name, status)
      `,
      )
      .eq('production_lot_id', lotId)
      .order('entry_date', { ascending: false });

    if (filters.startDate) {
      query = query.gte('entry_date', filters.startDate);
    }
    if (filters.endDate) {
      query = query.lte('entry_date', filters.endDate);
    }
    if (filters.entryType) {
      query = query.eq('entry_type', filters.entryType);
    }

    const { data, error } = await query;

    if (error) {
      throw new BadRequestException(
        `Failed to get daily production entries: ${error.message}`,
      );
    }

    return data;
  }

  async updateDailyProductionEntry(
    id: string,
    updateDto: UpdateDailyProductionEntryDto,
    userId: string,
  ): Promise<DailyProductionEntryResponseDto> {
    const database = this.databaseService.getUserClient();

    const { data: entry } = await database
      .from('daily_production_entries')
      .select('production_lot_id')
      .eq('id', id)
      .single();

    if (!entry) {
      throw new NotFoundException('Daily production entry not found');
    }

    await this.verifyLotOwnership(entry.production_lot_id, userId);

    let updateData: any = { ...updateDto };
    if (
      updateDto.actualQuantity !== undefined ||
      updateDto.plannedQuantity !== undefined
    ) {
      const { data: currentEntry } = await database
        .from('daily_production_entries')
        .select('planned_quantity, actual_quantity')
        .eq('id', id)
        .single();

      const plannedQuantity =
        updateDto.plannedQuantity ?? currentEntry?.planned_quantity ?? 0;
      const actualQuantity =
        updateDto.actualQuantity ?? currentEntry?.actual_quantity ?? 0;

      updateData.efficiency_percentage = plannedQuantity
        ? Math.round((actualQuantity / plannedQuantity) * 100)
        : 0;
    }

    const { data, error } = await database
      .from('daily_production_entries')
      .update(updateData)
      .eq('id', id)
      .select(
        `
        *,
        production_lot:production_lots(id, lot_number, production_quantity),
        production_process:production_processes(id, process_name, status)
      `,
      )
      .single();

    if (error) {
      throw new BadRequestException(
        `Failed to update daily production entry: ${error.message}`,
      );
    }

    return data;
  }

  async getDashboardData(
    userId: string,
    filters: { startDate?: string; endDate?: string },
  ): Promise<any> {
    const database = this.databaseService.getUserClient();

    let query = database
      .from('production_lots')
      .select(
        `
        *,
        bom:boms!inner(user_id),
        processes:production_processes(status),
        entries:daily_production_entries(actual_quantity, rejected_quantity, efficiency_percentage)
      `,
      )
      .eq('boms.user_id', userId);

    if (filters.startDate) {
      query = query.gte('created_at', filters.startDate);
    }
    if (filters.endDate) {
      query = query.lte('created_at', filters.endDate);
    }

    const { data: lots } = await query;

    const totalLots = lots?.length || 0;
    const activeLots = lots?.filter((lot) => lot.status === 'in_production').length || 0;
    const completedLots = lots?.filter((lot) => lot.status === 'completed').length || 0;
    const plannedLots = lots?.filter((lot) => lot.status === 'planned').length || 0;

    const overallProduction =
      lots?.reduce((sum, lot) => {
        const lotProduction =
          lot.entries?.reduce(
            (entrySum: number, entry: any) => entrySum + entry.actual_quantity,
            0,
          ) || 0;
        return sum + lotProduction;
      }, 0) || 0;

    const overallRejected =
      lots?.reduce((sum, lot) => {
        const lotRejected =
          lot.entries?.reduce(
            (entrySum: number, entry: any) => entrySum + entry.rejected_quantity,
            0,
          ) || 0;
        return sum + lotRejected;
      }, 0) || 0;

    const averageEfficiency = lots?.length
      ? Math.round(
          lots.reduce((sum, lot) => {
            const lotEfficiency = lot.entries?.length
              ? lot.entries.reduce(
                  (entrySum: number, entry: any) =>
                    entrySum + entry.efficiency_percentage,
                  0,
                ) / lot.entries.length
              : 0;
            return sum + lotEfficiency;
          }, 0) / lots.length,
        )
      : 0;

    return {
      summary: {
        totalLots,
        activeLots,
        completedLots,
        plannedLots,
        overallProduction,
        overallRejected,
        averageEfficiency,
      },
      lots: lots?.slice(0, 10) || [],
    };
  }

  private async verifyLotOwnership(lotId: string, userId: string): Promise<void> {
    if (!userId) {
      throw new UnauthorizedException('User ID not found in authenticated request');
    }

    const database = this.databaseService.getUserClient();

    const { data, error } = await database
      .from('production_lots')
      .select('id, boms!inner(user_id)')
      .eq('id', lotId)
      .eq('boms.user_id', userId)
      .maybeSingle();

    if (error) {
      throw new InternalServerErrorException(
        `Failed to verify production lot access: ${error.message}`,
      );
    }
    if (!data) {
      throw new NotFoundException(
        'Production lot not found or you do not have permission to access it',
      );
    }
  }

  private async verifyProcessOwnership(processId: string, userId: string): Promise<void> {
    const database = this.databaseService.getUserClient();

    const { data: process, error } = await database
      .from('production_processes')
      .select('id, production_lot_id')
      .eq('id', processId)
      .maybeSingle();

    if (error) {
      throw new InternalServerErrorException(
        `Failed to verify production process access: ${error.message}`,
      );
    }
    if (!process) {
      throw new NotFoundException(`Production process with ID ${processId} not found`);
    }

    await this.verifyLotOwnership(process.production_lot_id, userId);
  }

  private async calculateEstimatedLotCost(
    bomId: string,
    quantity: number,
  ): Promise<number> {
    const database = this.databaseService.getUserClient();

    const { data: bomCost } = await database
      .rpc('calculate_bom_total_cost', { bom_id: bomId })
      .single();

    const cost = typeof bomCost === 'number' ? bomCost : Number(bomCost) || 0;
    return cost * quantity;
  }

  private mapToProductionLotResponse(data: any): ProductionLotResponseDto {
    const bom = data.bom
      ? {
          id: data.bom.id,
          name: data.bom.name,
          items:
            data.bom.items?.map((item: any) => ({
              id: item.id,
              partNumber: item.part_number,
              description: item.description,
              quantity: item.quantity,
              itemType: item.item_type,
              unitCost: item.unit_cost,
              materialGrade: item.material_grade,
              makeBuy: item.make_buy,
            })) || [],
        }
      : undefined;

    const selectedBomItems =
      data.selected_bom_items?.map((selectedItem: any) => ({
        id: selectedItem.bom_item.id,
        partNumber: selectedItem.bom_item.part_number,
        description: selectedItem.bom_item.description,
        quantity: selectedItem.bom_item.quantity,
        itemType: selectedItem.bom_item.item_type,
        unitCost: selectedItem.bom_item.unit_cost,
        materialGrade: selectedItem.bom_item.material_grade,
        makeBuy: selectedItem.bom_item.make_buy,
      })) || [];

    return {
      id: data.id,
      bomId: data.bom_id,
      lotNumber: data.lot_number,
      productionQuantity: data.production_quantity,
      status: data.status,
      plannedStartDate: data.planned_start_date,
      plannedEndDate: data.planned_end_date,
      actualStartDate: data.actual_start_date,
      actualEndDate: data.actual_end_date,
      priority: data.priority,
      lotType: data.lot_type,
      totalMaterialCost: data.total_material_cost,
      totalProcessCost: data.total_process_cost,
      totalEstimatedCost: data.total_estimated_cost,
      remarks: data.remarks,
      createdBy: data.created_by,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
      bom: bom,
      selectedBomItems: selectedBomItems,
      vendorAssignments: data.vendor_assignments || [],
      processes: data.processes || [],
    };
  }

  private async createDefaultProcessesForLot(
    lotId: string,
    plannedStartDate: string,
    plannedEndDate: string,
  ): Promise<void> {
    const database = this.databaseService.getUserClient();

    const standardProcesses = [
      {
        process_name: 'Raw Material',
        description:
          'Raw material procurement, inspection, and preparation for production',
        process_sequence: 1,
        category: 'Material',
      },
      {
        process_name: 'Process Conversion',
        description: 'Core manufacturing and processing operations',
        process_sequence: 2,
        category: 'Production',
      },
      {
        process_name: 'Inspection',
        description: 'Quality inspection, testing, and validation processes',
        process_sequence: 3,
        category: 'Quality',
      },
      {
        process_name: 'Packing',
        description: 'Final packaging, labeling, and preparation for delivery',
        process_sequence: 4,
        category: 'Finishing',
      },
    ];

    const startDate = new Date(plannedStartDate);
    const endDate = new Date(plannedEndDate);
    const totalDays = Math.ceil(
      (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
    );
    const daysPerProcess = Math.max(1, Math.floor(totalDays / 4));

    const processesToCreate = standardProcesses.map((process, index) => {
      const processStart = new Date(startDate);
      processStart.setDate(startDate.getDate() + index * daysPerProcess);

      const processEnd = new Date(processStart);
      processEnd.setDate(processStart.getDate() + daysPerProcess - 1);

      if (index === standardProcesses.length - 1) {
        processEnd.setTime(endDate.getTime());
      }

      return {
        production_lot_id: lotId,
        process_id: null,
        process_sequence: process.process_sequence,
        process_name: process.process_name,
        description: process.description,
        planned_start_date: processStart.toISOString(),
        planned_end_date: processEnd.toISOString(),
        status: 'pending',
        completion_percentage: 0,
        quality_check_required: true,
        quality_status: 'pending',
      };
    });

    const { error } = await database
      .from('production_processes')
      .insert(processesToCreate);

    if (error) {
      this.logger.error('Failed to create default processes for lot', error);
      throw new InternalServerErrorException(
        `Failed to create default processes: ${error.message}`,
      );
    }

    this.logger.log(
      `Created ${standardProcesses.length} default processes for lot ${lotId}`,
    );
  }

  private validateStatusTransition(currentStatus: string, newStatus: string): void {
    const allowedTransitions: Record<string, string[]> = {
      PLANNED: ['MATERIALS_ORDERED', 'CANCELLED', 'IN_PRODUCTION'],
      MATERIALS_ORDERED: ['IN_PRODUCTION', 'ON_HOLD', 'CANCELLED'],
      IN_PRODUCTION: ['COMPLETED', 'ON_HOLD', 'CANCELLED'],
      ON_HOLD: ['IN_PRODUCTION', 'CANCELLED'],
      COMPLETED: ['ON_HOLD'],
      CANCELLED: ['PLANNED'],
    };

    const allowedNext = allowedTransitions[currentStatus] || [];

    if (!allowedNext.includes(newStatus)) {
      throw new BadRequestException(
        `Invalid status transition from ${currentStatus} to ${newStatus}. ` +
          `Allowed transitions: ${allowedNext.join(', ')}`,
      );
    }
  }
}
