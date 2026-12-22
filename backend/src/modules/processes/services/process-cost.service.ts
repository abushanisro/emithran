import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { Logger } from '../../../common/logger/logger.service';
import { DatabaseService } from '../../../common/database/database.service';
import {
  ExchangeRateService,
  organizationIdOf,
} from '../../../common/exchange-rate/exchange-rate.service';
import { getCurrencyForLocation } from '../../mhr/constants/mhr-calculation.constants';
import {
  calculatorColumnsFromClient,
  NO_CALCULATION,
} from '../../bom-items/costing/shared/calculator-run';
import {
  PROCESS_COST_MONEY_COLUMNS,
  processCostRowsInUsd,
  resolvePersistedProcessCost,
} from '../../bom-items/costing/shared/core/persisted-process-cost';
import {
  CreateProcessCostDto,
  UpdateProcessCostDto,
  QueryProcessCostsDto,
  ProcessCostResponseDto,
  ProcessCostListResponseDto,
} from '../dto/process-cost.dto';
import {
  ProcessCostCalculationEngine,
  ProcessCostInput,
} from '../engines/process-cost-calculation.engine';

@Injectable()
export class ProcessCostService {
  private readonly calculationEngine: ProcessCostCalculationEngine;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
    private readonly exchangeRateService: ExchangeRateService,
  ) {
    this.calculationEngine = new ProcessCostCalculationEngine();
  }

  async findAll(
    query: QueryProcessCostsDto,
    userId?: string,
    accessToken?: string,
  ): Promise<ProcessCostListResponseDto> {
    this.logger.log('Fetching all process costs', 'ProcessCostService');

    const page = query.page || 1;
    const limit = Math.min(query.limit || 10, 100);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let queryBuilder = this.databaseService
      .getUserClient(accessToken)
      .from('process_cost_records')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (query.isActive !== undefined) {
      queryBuilder = queryBuilder.eq('is_active', query.isActive);
    }

    if (query.processId) {
      queryBuilder = queryBuilder.eq('process_id', query.processId);
    }

    if (query.bomItemId) {
      queryBuilder = queryBuilder.eq('bom_item_id', query.bomItemId);
    }

    if (query.bomItemIds && query.bomItemIds.length > 0) {
      queryBuilder = queryBuilder.in('bom_item_id', query.bomItemIds);
    }

    const { data, error, count } = await queryBuilder;

    if (error) {
      this.logger.error(
        `Error fetching process costs: ${error.message}`,
        'ProcessCostService',
      );

      if (error.message.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to access these process cost records.',
        );
      }
      if (error.message.includes('invalid input syntax for type uuid')) {
        throw new BadRequestException(
          'One or more filter values have invalid format. Please check your process ID, BOM item ID filters.',
        );
      }
      throw new InternalServerErrorException(
        'Unable to retrieve process cost records. Please try again later.',
      );
    }

    const rows = data || [];
    const missingIds = [
      ...new Set(
        rows
          .filter((r) => (!r.process_group || !r.operation) && r.process_id)
          .map((r) => String(r.process_id)),
      ),
    ];
    const processMap = new Map<
      string,
      { process_name: string; process_category: string }
    >();
    if (missingIds.length > 0) {
      const { data: procs } = await this.databaseService
        .getUserClient(accessToken)
        .from('processes')
        .select('id, process_name, process_category')
        .in('id', missingIds);
      (procs || []).forEach((p) => processMap.set(String(p.id), p));
    }
    const enriched = rows.map((r) => {
      if ((!r.process_group || !r.operation) && r.process_id) {
        const p = processMap.get(String(r.process_id));
        if (p)
          return {
            ...r,
            process_group: r.process_group || p.process_category,
            operation: r.operation || p.process_name,
          };
      }
      return r;
    });

    const inUsd = await this.rowsInUsd(enriched, accessToken);
    const records = inUsd.map((row) => ProcessCostResponseDto.fromDatabase(row));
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
  ): Promise<ProcessCostResponseDto> {
    this.logger.log(`Fetching process cost: ${id}`, 'ProcessCostService');

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('process_cost_records')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      this.logger.error(
        `Error fetching process cost ${id}: ${error.message}`,
        'ProcessCostService',
      );

      if (error.message.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to access this process cost record.',
        );
      }

      if (error.message.includes('invalid input syntax for type uuid')) {
        throw new BadRequestException('Invalid process cost ID format provided.');
      }

      throw new InternalServerErrorException(
        'Unable to retrieve process cost record. Please try again later.',
      );
    }

    if (!data) {
      this.logger.error(`Process cost not found: ${id}`, 'ProcessCostService');
      throw new NotFoundException(
        `Process cost record with ID ${id} was not found or you do not have access to it.`,
      );
    }

    let row = data;
    if ((!row.process_group || !row.operation) && row.process_id) {
      const { data: proc } = await this.databaseService
        .getClient(accessToken)
        .from('processes')
        .select('process_name, process_category')
        .eq('id', String(row.process_id))
        .single();
      if (proc)
        row = {
          ...row,
          process_group: row.process_group || proc.process_category,
          operation: row.operation || proc.process_name,
        };
    }

    const [rowUsd] = await this.rowsInUsd([row], accessToken);
    const recalculatedData = this.recalculateRecord(rowUsd);

    return ProcessCostResponseDto.fromDatabase(recalculatedData);
  }

  private async deriveMachineFields(
    mhrId: string | null | undefined,
    benchmarkMhrId: string | number | null | undefined,
    accessToken: string,
  ): Promise<{ machine_name: string | null; machine_class: string | null }> {
    if (mhrId) {
      const { data, error } = await this.databaseService
        .getClient(accessToken)
        .from('mhr_records')
        .select('machine_name, machine_class')
        .eq('id', mhrId)
        .maybeSingle();

      if (error || !data) {
        if (error) {
          this.logger.error(
            `Error resolving MHR ${mhrId} for machine_name/machine_class derivation: ${error.message}`,
            'ProcessCostService',
          );
        }
        throw new BadRequestException(
          'The specified MHR record does not exist or is not accessible.',
        );
      }

      return {
        machine_name: data.machine_name ?? null,
        machine_class: data.machine_class ?? null,
      };
    }

    if (benchmarkMhrId) {
      const rawId = String(benchmarkMhrId).replace(/^bm-mhr-/, '');

      const { data, error } = await this.databaseService
        .getPrivilegedClient('reference-data: mhr/lhr benchmark rates, global shared')
        .from('mhr_benchmark_rates')
        .select('machine_name, machine_class')
        .eq('id', rawId)
        .maybeSingle();

      if (error || !data) {
        if (error) {
          this.logger.error(
            `Error resolving benchmark MHR ${benchmarkMhrId} (raw id ${rawId}) for machine_name/machine_class derivation: ${error.message}`,
            'ProcessCostService',
          );
        }
        throw new BadRequestException(
          'The specified benchmark machine rate does not exist or is not accessible.',
        );
      }

      return {
        machine_name: data.machine_name ?? null,
        machine_class: data.machine_class ?? null,
      };
    }

    return { machine_name: null, machine_class: null };
  }

  private async deriveLaborFields(
    lhrId: string | null | undefined,
    benchmarkLhrId: string | number | null | undefined,
    accessToken: string,
    mhrId?: string | null | undefined,
  ): Promise<{ labor_type: string | null }> {
    if (lhrId) {
      const { data, error } = await this.databaseService
        .getClient(accessToken)
        .from('lhr_records')
        .select('labour_type')
        .eq('id', lhrId)
        .maybeSingle();

      if (error || !data) {
        if (error) {
          this.logger.error(
            `Error resolving LHR ${lhrId} for labor_type derivation: ${error.message}`,
            'ProcessCostService',
          );
        }
        throw new BadRequestException(
          'The specified LHR record does not exist or is not accessible.',
        );
      }

      return { labor_type: data.labour_type ?? null };
    }

    if (benchmarkLhrId) {
      const rawId = String(benchmarkLhrId).replace(/^bm-lhr-/, '');

      const { data, error } = await this.databaseService
        .getPrivilegedClient('reference-data: mhr/lhr benchmark rates, global shared')
        .from('lhr_benchmark_rates')
        .select('labour_type')
        .eq('id', rawId)
        .maybeSingle();

      if (error || !data) {
        if (error) {
          this.logger.error(
            `Error resolving benchmark LHR ${benchmarkLhrId} (raw id ${rawId}) for labor_type derivation: ${error.message}`,
            'ProcessCostService',
          );
        }
        throw new BadRequestException(
          'The specified benchmark LHR rate does not exist or is not accessible.',
        );
      }

      return { labor_type: data.labour_type ?? null };
    }

    if (mhrId) {
      const { data, error } = await this.databaseService
        .getClient(accessToken)
        .from('mhr_records')
        .select('wage_grade, machine_name, usd_lhr_total')
        .eq('id', mhrId)
        .maybeSingle();

      if (error) {
        this.logger.error(
          `Error resolving MHR ${mhrId} for labor_type derivation: ${error.message}`,
          'ProcessCostService',
        );
        return { labor_type: null };
      }
      if (!data) return { labor_type: null };

      if (!(Number(data.usd_lhr_total) > 0)) return { labor_type: null };

      return {
        labor_type: data.wage_grade
          ? `${data.wage_grade} (${data.machine_name ?? 'machine rate'})`
          : `Machine rate (${data.machine_name ?? mhrId})`,
      };
    }

    return { labor_type: null };
  }

  async create(
    createDto: CreateProcessCostDto,
    userId: string,
    accessToken: string,
    organizationId?: string,
  ): Promise<ProcessCostResponseDto> {
    this.logger.log('Creating process cost record', 'ProcessCostService');

    const rates = await this.exchangeRateService.getSnapshot(
      accessToken,
      organizationId ?? null,
    );
    const { currency: createLocalCurrency } = getCurrencyForLocation(
      createDto.location ?? '',
    );
    const toUsdCreate = (v: number | undefined): number | undefined =>
      v != null ? rates.toUsd(v, createLocalCurrency) : v;

    const calculationInput: ProcessCostInput = {
      opNbr: createDto.opNbr,
      directRate: toUsdCreate(createDto.directRate)!,
      indirectRate: toUsdCreate(createDto.indirectRate),
      fringeRate: toUsdCreate(createDto.fringeRate),
      machineRate: toUsdCreate(createDto.machineRate),
      machineValue: toUsdCreate(createDto.machineValue),
      currency: 'USD',
      shiftPatternHoursPerDay: createDto.shiftPatternHoursPerDay,
      setupManning: createDto.setupManning,
      setupTime: createDto.setupTime,
      batchSize: createDto.batchSize,
      heads: createDto.heads,
      cycleTime: createDto.cycleTime,
      partsPerCycle: createDto.partsPerCycle,
      scrap: createDto.scrap,
      facilityId: createDto.facilityId,
      facilityRateId: createDto.facilityRateId,
      shiftPatternId: createDto.shiftPatternId,
    };

    let calculationResult: ReturnType<typeof this.calculationEngine.calculate>;
    try {
      calculationResult = this.calculationEngine.calculate(calculationInput);
    } catch (err: any) {
      throw new BadRequestException(err.message || 'Invalid process cost input');
    }

    const machineFields = await this.deriveMachineFields(
      createDto.mhrId,
      createDto.benchmarkMhrId,
      accessToken,
    );
    const laborFields = await this.deriveLaborFields(
      createDto.lhrId,
      createDto.benchmarkLhrId,
      accessToken,
      createDto.mhrId,
    );

    const recordData = {
      op_nbr: createDto.opNbr || 0,
      process_group: createDto.processGroup,
      process_route: createDto.processRoute,
      operation: createDto.operation,
      category: createDto.category ?? null,
      location: createDto.location ?? null,
      mhr_id: createDto.mhrId,
      benchmark_mhr_id: createDto.benchmarkMhrId ?? null,
      machine_name: machineFields.machine_name,
      machine_class: machineFields.machine_class,
      lhr_id: createDto.lhrId,
      benchmark_lhr_id: createDto.benchmarkLhrId ?? null,
      labor_type: laborFields.labor_type,
      facility_category_id: createDto.facilityCategoryId,
      facility_type_id: createDto.facilityTypeId,
      supplier_id: createDto.supplierId,
      supplier_location_id: createDto.supplierLocationId,
      facility_id: createDto.facilityId,
      facility_rate_id: createDto.facilityRateId,
      direct_rate: toUsdCreate(createDto.directRate) ?? 0,
      indirect_rate: toUsdCreate(createDto.indirectRate) || 0,
      fringe_rate: toUsdCreate(createDto.fringeRate) || 0,
      machine_rate: toUsdCreate(createDto.machineRate) || 0,
      machine_value: toUsdCreate(createDto.machineValue) || 0,
      labor_rate: toUsdCreate(createDto.laborRate) || 0,
      currency: 'USD',
      shift_pattern_id: createDto.shiftPatternId,
      shift_pattern_hours_per_day: createDto.shiftPatternHoursPerDay,
      setup_manning: createDto.setupManning,
      setup_time: createDto.setupTime,
      batch_size: createDto.batchSize,
      heads: createDto.heads,
      cycle_time: createDto.cycleTime,
      parts_per_cycle: createDto.partsPerCycle,
      scrap: createDto.scrap,
      ...calculatorColumnsFromClient(createDto),

      total_cost_per_part: calculationResult.totalCostPerPart,
      setup_cost_per_part: calculationResult.setupCostPerPart,
      total_cycle_cost_per_part: calculationResult.totalCycleCostPerPart,
      total_cost_before_scrap: calculationResult.totalCostBeforeScrap,
      scrap_adjustment: calculationResult.scrapAdjustment,
      total_batch_cost: calculationResult.totalBatchCost,
      calculation_breakdown: calculationResult,

      is_active: createDto.isActive !== false,
      notes: createDto.notes,
      user_id: userId,
      organization_id: organizationId ?? null,

      process_id: createDto.processId,
      process_route_id: createDto.processRouteId,
      bom_item_id: createDto.bomItemId,
    };

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('process_cost_records')
      .insert(recordData)
      .select()
      .single();

    if (error || !data) {
      this.logger.error(
        `Error creating process cost: ${error?.message}`,
        'ProcessCostService',
      );

      if (error) {
        if (error.message.includes('duplicate key')) {
          throw new ConflictException(
            'A process cost record with this configuration already exists. Please modify your input or update the existing record.',
          );
        }

        if (error.message.includes('violates foreign key constraint')) {
          if (error.message.includes('process_id')) {
            throw new BadRequestException(
              'The specified process does not exist or you do not have access to it.',
            );
          }
          if (error.message.includes('bom_item_id')) {
            throw new BadRequestException(
              'The specified BOM item does not exist or has been deleted.',
            );
          }
          if (error.message.includes('mhr_id')) {
            throw new BadRequestException(
              'The specified MHR record does not exist or is not accessible.',
            );
          }
          if (error.message.includes('user_id')) {
            throw new BadRequestException(
              'User account is not valid. Please log in again.',
            );
          }
        }

        if (error.message.includes('violates check constraint')) {
          if (error.message.includes('positive_rates')) {
            throw new BadRequestException('All rate values must be positive numbers.');
          }
          if (error.message.includes('positive_values')) {
            throw new BadRequestException(
              'Time, quantity, and cost values must be positive numbers.',
            );
          }
          if (error.message.includes('cycle_time_positive')) {
            throw new BadRequestException('Cycle time must be greater than zero.');
          }
          if (error.message.includes('batch_size_positive')) {
            throw new BadRequestException('Batch size must be greater than zero.');
          }
        }
      }

      throw new InternalServerErrorException(
        `Failed to create process cost record: ${error?.message || 'Unknown database error'}`,
      );
    }

    return ProcessCostResponseDto.fromDatabase(data);
  }

  async update(
    id: string,
    updateDto: UpdateProcessCostDto,
    userId: string,
    accessToken: string,
  ): Promise<ProcessCostResponseDto> {
    this.logger.log(`Updating process cost: ${id}`, 'ProcessCostService');

    const { data: existing, error: fetchError } = await this.databaseService
      .getClient(accessToken)
      .from('process_cost_records')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchError) {
      this.logger.error(
        `Error fetching process cost for update ${id}: ${fetchError.message}`,
        'ProcessCostService',
      );

      if (fetchError.message.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to update this process cost record.',
        );
      }

      if (fetchError.message.includes('invalid input syntax for type uuid')) {
        throw new BadRequestException('Invalid process cost ID format provided.');
      }

      throw new InternalServerErrorException(
        'Unable to retrieve process cost record for update.',
      );
    }

    if (!existing) {
      this.logger.error(`Process cost not found: ${id}`, 'ProcessCostService');
      throw new NotFoundException(
        `Process cost record with ID ${id} was not found or you do not have access to it.`,
      );
    }
    const storedCurrency = String(existing.currency ?? 'USD')
      .trim()
      .toUpperCase();
    const fromForeign = storedCurrency !== 'USD';
    const [existingUsd] = await this.rowsInUsd([existing], accessToken);

    let machineFields:
      { machine_name: string | null; machine_class: string | null } | undefined;
    if (updateDto.mhrId !== undefined || updateDto.benchmarkMhrId !== undefined) {
      machineFields = await this.deriveMachineFields(
        updateDto.mhrId,
        updateDto.benchmarkMhrId,
        accessToken,
      );
    }

    let laborFields: { labor_type: string | null } | undefined;
    if (
      updateDto.lhrId !== undefined ||
      updateDto.benchmarkLhrId !== undefined ||
      updateDto.mhrId !== undefined
    ) {
      laborFields = await this.deriveLaborFields(
        updateDto.lhrId,
        updateDto.benchmarkLhrId,
        accessToken,
        updateDto.mhrId ?? existing.mhr_id,
      );
    }

    const rates = await this.exchangeRateService.getSnapshot(
      accessToken,
      organizationIdOf(existing),
    );
    const { currency: updateLocalCurrency } = getCurrencyForLocation(
      updateDto.location ?? existing.location ?? '',
    );
    const toUsdIfProvided = (v: number | undefined): number | undefined =>
      v !== undefined ? rates.toUsd(v, updateLocalCurrency) : undefined;
    const directRateUsd =
      toUsdIfProvided(updateDto.directRate) ?? existingUsd.direct_rate;
    const indirectRateUsd =
      toUsdIfProvided(updateDto.indirectRate) ?? existingUsd.indirect_rate;
    const fringeRateUsd =
      toUsdIfProvided(updateDto.fringeRate) ?? existingUsd.fringe_rate;
    const machineRateUsd =
      toUsdIfProvided(updateDto.machineRate) ?? existingUsd.machine_rate;
    const machineValueUsd =
      toUsdIfProvided(updateDto.machineValue) ?? existingUsd.machine_value;
    const laborRateUsd = toUsdIfProvided(updateDto.laborRate) ?? existingUsd.labor_rate;

    const merged = {
      opNbr: updateDto.opNbr ?? existing.op_nbr,
      directRate: directRateUsd,
      indirectRate: indirectRateUsd,
      fringeRate: fringeRateUsd,
      machineRate: machineRateUsd,
      machineValue: machineValueUsd,
      currency: 'USD',
      shiftPatternHoursPerDay:
        updateDto.shiftPatternHoursPerDay ?? existing.shift_pattern_hours_per_day,
      setupManning: updateDto.setupManning ?? existing.setup_manning,
      setupTime: updateDto.setupTime ?? existing.setup_time,
      batchSize: updateDto.batchSize ?? existing.batch_size,
      heads: updateDto.heads ?? existing.heads,
      cycleTime: updateDto.cycleTime ?? existing.cycle_time,
      partsPerCycle: updateDto.partsPerCycle ?? existing.parts_per_cycle,
      scrap: updateDto.scrap ?? existing.scrap,
      facilityId: updateDto.facilityId ?? existing.facility_id,
      facilityRateId: updateDto.facilityRateId ?? existing.facility_rate_id,
      shiftPatternId: updateDto.shiftPatternId ?? existing.shift_pattern_id,
    };

    const calculationResult = this.calculationEngine.calculate(merged);

    const updateData: any = {};

    if (updateDto.opNbr !== undefined) updateData.op_nbr = updateDto.opNbr;
    if (updateDto.processGroup !== undefined)
      updateData.process_group = updateDto.processGroup;
    if (updateDto.processRoute !== undefined)
      updateData.process_route = updateDto.processRoute;
    if (updateDto.operation !== undefined) updateData.operation = updateDto.operation;
    if (updateDto.category !== undefined) updateData.category = updateDto.category;
    if (updateDto.location !== undefined) updateData.location = updateDto.location;
    if (updateDto.mhrId !== undefined) updateData.mhr_id = updateDto.mhrId;
    if (updateDto.benchmarkMhrId !== undefined)
      updateData.benchmark_mhr_id = updateDto.benchmarkMhrId;
    if (machineFields) {
      updateData.machine_name = machineFields.machine_name;
      updateData.machine_class = machineFields.machine_class;
    }
    if (updateDto.lhrId !== undefined) updateData.lhr_id = updateDto.lhrId;
    if (updateDto.benchmarkLhrId !== undefined)
      updateData.benchmark_lhr_id = updateDto.benchmarkLhrId;
    if (laborFields) {
      updateData.labor_type = laborFields.labor_type;
    }
    if (updateDto.facilityCategoryId !== undefined)
      updateData.facility_category_id = updateDto.facilityCategoryId;
    if (updateDto.facilityTypeId !== undefined)
      updateData.facility_type_id = updateDto.facilityTypeId;
    if (updateDto.supplierId !== undefined) updateData.supplier_id = updateDto.supplierId;
    if (updateDto.supplierLocationId !== undefined)
      updateData.supplier_location_id = updateDto.supplierLocationId;
    if (updateDto.facilityId !== undefined) updateData.facility_id = updateDto.facilityId;
    if (updateDto.facilityRateId !== undefined)
      updateData.facility_rate_id = updateDto.facilityRateId;
    if (updateDto.directRate !== undefined) updateData.direct_rate = directRateUsd;
    if (updateDto.indirectRate !== undefined) updateData.indirect_rate = indirectRateUsd;
    if (updateDto.fringeRate !== undefined) updateData.fringe_rate = fringeRateUsd;
    if (updateDto.machineRate !== undefined) updateData.machine_rate = machineRateUsd;
    if (updateDto.machineValue !== undefined) updateData.machine_value = machineValueUsd;
    if (updateDto.laborRate !== undefined) updateData.labor_rate = laborRateUsd;
    if (updateDto.currency !== undefined) updateData.currency = 'USD';
    if (updateDto.shiftPatternId !== undefined)
      updateData.shift_pattern_id = updateDto.shiftPatternId;
    if (updateDto.shiftPatternHoursPerDay !== undefined)
      updateData.shift_pattern_hours_per_day = updateDto.shiftPatternHoursPerDay;
    if (updateDto.setupManning !== undefined)
      updateData.setup_manning = updateDto.setupManning;
    if (updateDto.setupTime !== undefined) updateData.setup_time = updateDto.setupTime;
    if (updateDto.batchSize !== undefined) updateData.batch_size = updateDto.batchSize;
    if (updateDto.heads !== undefined) updateData.heads = updateDto.heads;
    if (updateDto.cycleTime !== undefined) updateData.cycle_time = updateDto.cycleTime;
    if (updateDto.calculatorId !== undefined || updateDto.calculatorRun !== undefined) {
      Object.assign(updateData, calculatorColumnsFromClient(updateDto));
    } else if (
      updateDto.cycleTime !== undefined &&
      updateDto.cycleTime !== Number((existing as { cycle_time?: unknown }).cycle_time)
    ) {
      Object.assign(updateData, NO_CALCULATION);
    }
    if (updateDto.partsPerCycle !== undefined)
      updateData.parts_per_cycle = updateDto.partsPerCycle;
    if (updateDto.scrap !== undefined) updateData.scrap = updateDto.scrap;
    if (updateDto.isActive !== undefined) updateData.is_active = updateDto.isActive;
    if (updateDto.notes !== undefined) updateData.notes = updateDto.notes;
    if (updateDto.processId !== undefined) updateData.process_id = updateDto.processId;
    if (updateDto.processRouteId !== undefined)
      updateData.process_route_id = updateDto.processRouteId;
    if (updateDto.bomItemId !== undefined) updateData.bom_item_id = updateDto.bomItemId;

    const otherCostPerPart =
      existingUsd.other_cost_per_part != null
        ? Number(existingUsd.other_cost_per_part)
        : 0;
    const totalCostPerPart = calculationResult.totalCostPerPart + otherCostPerPart;
    updateData.total_cost_per_part = totalCostPerPart;
    updateData.setup_cost_per_part = calculationResult.setupCostPerPart;
    updateData.total_cycle_cost_per_part = calculationResult.totalCycleCostPerPart;
    updateData.total_cost_before_scrap =
      calculationResult.totalCostBeforeScrap + otherCostPerPart;
    updateData.scrap_adjustment = calculationResult.scrapAdjustment;
    updateData.total_batch_cost = totalCostPerPart * merged.batchSize;
    updateData.calculation_breakdown =
      otherCostPerPart > 0
        ? {
            ...calculationResult,
            otherCostPerPart,
            totalCostPerPart,
            totalBatchCost: updateData.total_batch_cost,
          }
        : calculationResult;

    if (fromForeign) {
      for (const col of PROCESS_COST_MONEY_COLUMNS) {
        if (updateData[col] === undefined && existingUsd[col] !== undefined)
          updateData[col] = existingUsd[col];
      }
      updateData.currency = 'USD';
      updateData.cost_currency_basis = 'converted';
      updateData.cost_currency_local = storedCurrency;
      updateData.cost_fx_rate_from_local = rates.toUsd(1, storedCurrency);
    }

    updateData.is_override = true;

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('process_cost_records')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error || !data) {
      this.logger.error(
        `Error updating process cost: ${error?.message}`,
        'ProcessCostService',
      );

      if (error) {
        if (error.message.includes('row was updated by another user')) {
          throw new ConflictException(
            'This process cost record has been modified by another user. Please refresh and try again.',
          );
        }

        if (error.message.includes('violates check constraint')) {
          if (error.message.includes('positive_rates')) {
            throw new BadRequestException('All rate values must be positive numbers.');
          }
          if (error.message.includes('positive_values')) {
            throw new BadRequestException(
              'Time, quantity, and cost values must be positive numbers.',
            );
          }
        }

        if (error.message.includes('violates foreign key constraint')) {
          if (error.message.includes('process_id')) {
            throw new BadRequestException(
              'The specified process does not exist or you do not have access to it.',
            );
          }
          if (error.message.includes('bom_item_id')) {
            throw new BadRequestException(
              'The specified BOM item does not exist or has been deleted.',
            );
          }
        }
      }

      throw new InternalServerErrorException(
        'Failed to update process cost record. Please verify your input and try again.',
      );
    }

    return ProcessCostResponseDto.fromDatabase(data);
  }

  async remove(
    id: string,
    userId: string,
    accessToken: string,
  ): Promise<{ message: string }> {
    this.logger.log(`Deleting process cost: ${id}`, 'ProcessCostService');

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('process_cost_records')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(
        `Error deleting process cost: ${error.message}`,
        'ProcessCostService',
      );

      if (error.message.includes('violates foreign key constraint')) {
        throw new ConflictException(
          'This process cost record cannot be deleted as it is being referenced by other calculations or processes. Please remove those references first.',
        );
      }

      throw new InternalServerErrorException(
        'Failed to delete process cost record. Please try again later.',
      );
    }

    return { message: 'Process cost deleted successfully' };
  }

  async calculateOnly(input: ProcessCostInput): Promise<any> {
    this.logger.log('Calculating process cost (no save)', 'ProcessCostService');

    try {
      if (!input || typeof input !== 'object') {
        throw new BadRequestException('Invalid calculation input provided.');
      }

      if (input.cycleTime <= 0) {
        throw new BadRequestException(
          'Cycle time must be greater than zero for cost calculation.',
        );
      }

      if (input.batchSize <= 0) {
        throw new BadRequestException(
          'Batch size must be greater than zero for cost calculation.',
        );
      }

      const result = this.calculationEngine.calculate(input);
      return result;
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }

      this.logger.error(`Calculation error: ${error.message}`, 'ProcessCostService');

      if (error.message.includes('division by zero')) {
        throw new BadRequestException(
          'Invalid calculation parameters detected. Please check that all time and quantity values are greater than zero.',
        );
      }

      if (error.message.includes('invalid number')) {
        throw new BadRequestException('All numeric input values must be valid numbers.');
      }

      if (
        error.message.startsWith('Cycle Time must be') ||
        error.message.startsWith('Batch Size must be') ||
        error.message.startsWith('Parts Per Cycle must be') ||
        error.message.startsWith('Setup Time must be') ||
        error.message.startsWith('Heads must be') ||
        error.message.startsWith('Scrap must be') ||
        error.message.includes('must be between')
      ) {
        throw new BadRequestException(error.message);
      }

      throw new InternalServerErrorException(
        'Process cost calculation failed due to an unexpected error. Please verify your input values.',
      );
    }
  }

  private recalculateRecord(record: any): any {
    const input: ProcessCostInput = {
      opNbr: record.op_nbr,
      directRate: parseFloat(record.direct_rate) || 0,
      indirectRate: parseFloat(record.indirect_rate) || 0,
      fringeRate: parseFloat(record.fringe_rate) || 0,
      machineRate: parseFloat(record.machine_rate) || 0,
      machineValue: parseFloat(record.machine_value) || 0,
      currency: record.currency,
      shiftPatternHoursPerDay: parseFloat(record.shift_pattern_hours_per_day),
      setupManning: parseFloat(record.setup_manning) || 0,
      setupTime: parseFloat(record.setup_time) || 0,
      batchSize: parseFloat(record.batch_size) || 1,
      heads: parseFloat(record.heads) || 0,
      cycleTime: parseFloat(record.cycle_time) || 0,
      partsPerCycle: parseFloat(record.parts_per_cycle) || 1,
      scrap: parseFloat(record.scrap) || 0,
      facilityId: record.facility_id,
      facilityRateId: record.facility_rate_id,
      shiftPatternId: record.shift_pattern_id,
    };

    const calculationResult = this.calculationEngine.calculate(input);

    const stored = resolvePersistedProcessCost(record);

    return {
      ...record,
      total_cost_per_part:
        stored.source === 'stored'
          ? stored.totalCostPerPart
          : calculationResult.totalCostPerPart,
      setup_cost_per_part:
        stored.source === 'stored'
          ? stored.setupCostPerPart
          : calculationResult.setupCostPerPart,
      total_cycle_cost_per_part:
        stored.source === 'stored'
          ? stored.cycleCostPerPart
          : calculationResult.totalCycleCostPerPart,
      total_cost_before_scrap: calculationResult.totalCostBeforeScrap,
      scrap_adjustment: calculationResult.scrapAdjustment,
      total_batch_cost: calculationResult.totalBatchCost,
      calculation_breakdown: calculationResult,
    };
  }

  private rowsInUsd<T extends { currency?: string | null }>(
    rows: T[],
    accessToken?: string,
  ): Promise<T[]> {
    return processCostRowsInUsd(rows, (org) =>
      this.exchangeRateService.getSnapshot(accessToken ?? null, org),
    );
  }
}
