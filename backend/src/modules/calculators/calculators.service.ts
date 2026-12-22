import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Logger } from '../../common/logger/logger.service';
import { DatabaseService } from '../../common/database/database.service';
import { evaluateCalculatorFormulas } from './calculator-formula-evaluator';
import {
  CreateCalculatorDto,
  UpdateCalculatorDto,
  QueryCalculatorDto,
  ExecuteCalculatorDto,
  CreateFieldDto,
  UpdateFieldDto,
} from './dto/calculator.dto';
import { orIlikeContains } from '../../common/db/postgrest-filter';

@Injectable()
export class CalculatorsServiceV2 {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
  ) {}

  async findAll(query: QueryCalculatorDto, userId: string, accessToken: string) {
    this.logger.log(`Fetching calculators for user: ${userId}`, 'CalculatorsServiceV2');

    const page = query.page || 1;
    const limit = Math.min(query.limit || 10, 100);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const client = this.databaseService.getClient(accessToken);

    let queryBuilder = client
      .from('calculators')
      .select(
        query.summary
          ? '*'
          : `
        *,
        fields:calculator_fields(*),
        formulas:calculator_formulas(*)
      `,
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);

    if (query.search) {
      queryBuilder = queryBuilder.or(
        orIlikeContains(['name', 'description'], query.search),
      );
    }

    if (query.calcCategory) {
      queryBuilder = queryBuilder.eq('calc_category', query.calcCategory);
    }

    if (query.calculatorType) {
      queryBuilder = queryBuilder.eq('calculator_type', query.calculatorType);
    }

    if (query.isTemplate !== undefined) {
      queryBuilder = queryBuilder.eq('is_template', query.isTemplate);
    }

    if (query.isPublic !== undefined) {
      queryBuilder = queryBuilder.eq('is_public', query.isPublic);
    }

    const { data, error, count } = await queryBuilder;

    if (error?.code === 'PGRST103')
      return { calculators: [], total: count ?? 0, page, limit, hasMore: false };

    if (error) {
      this.logger.error(
        `Failed to fetch calculators: ${error.message}`,
        'CalculatorsServiceV2',
      );
      throw new Error(error.message);
    }

    const active = (data || []).filter((c: any) => !c.retired_at);
    const groups = await this.processGroupsOf(
      client,
      active as unknown as Array<{ id: string; name: string }>,
    );
    return {
      calculators: active.map((c: any) => ({
        ...c,
        process_groups: groups.get(String(c.id)) ?? [],
      })),
      total: Math.max((count || 0) - ((data || []).length - active.length), 0),
      page,
      limit,
      hasMore: from + (data || []).length < (count ?? 0),
    };
  }

  private async processGroupsOf(
    client: ReturnType<DatabaseService['getClient']>,
    calculators: Array<{ id: string; name: string }>,
  ): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (calculators.length === 0) return out;
    const select = 'calculator_id, calculator_name, process_group';
    const [byId, byName] = await Promise.all([
      client
        .from('process_calculator_mappings')
        .select(select)
        .in(
          'calculator_id',
          calculators.map((c) => c.id),
        ),
      client
        .from('process_calculator_mappings')
        .select(select)
        .is('calculator_id', null)
        .in(
          'calculator_name',
          calculators.map((c) => c.name),
        ),
    ]);
    if (byId.error || byName.error) {
      this.logger.error(
        `Failed to read the calculators' process groups: ${(byId.error ?? byName.error)!.message}`,
        'CalculatorsServiceV2',
      );
      return out;
    }
    const idOfName = new Map(calculators.map((c) => [c.name, c.id]));
    for (const m of [...(byId.data ?? []), ...(byName.data ?? [])] as Array<{
      calculator_id: string | null;
      calculator_name: string | null;
      process_group: string | null;
    }>) {
      const id =
        m.calculator_id ??
        (m.calculator_name ? idOfName.get(m.calculator_name) : undefined);
      if (!id || !m.process_group) continue;
      const list = out.get(id) ?? [];
      if (!list.includes(m.process_group)) list.push(m.process_group);
      out.set(id, list);
    }
    for (const list of out.values()) list.sort();
    return out;
  }

  async findOne(id: string, userId: string, accessToken: string) {
    this.logger.log(
      `Fetching calculator: ${id} for user: ${userId}`,
      'CalculatorsServiceV2',
    );

    const client = this.databaseService.getClient(accessToken);

    const { data, error } = await client
      .from('calculators')
      .select(
        `
        *,
        fields:calculator_fields(*),
        formulas:calculator_formulas(*)
      `,
      )
      .eq('id', id)
      .single();

    if (error || !data) {
      throw new NotFoundException(`Calculator not found or access denied: ${id}`);
    }

    if (data.fields) {
      data.fields.sort(
        (a: any, b: any) => (a.display_order || 0) - (b.display_order || 0),
      );
    }

    if (data.formulas) {
      data.formulas.sort(
        (a: any, b: any) => (a.execution_order || 0) - (b.execution_order || 0),
      );
    }

    return data;
  }

  async create(
    dto: CreateCalculatorDto,
    userId: string,
    accessToken: string,
    organizationId: string,
  ) {
    this.logger.log(`Creating calculator: ${dto.name}`, 'CalculatorsServiceV2');

    const client = this.databaseService.getClient(accessToken);

    const { data: calculator, error: calcError } = await client
      .from('calculators')
      .insert({
        user_id: userId,
        organization_id: organizationId,
        name: dto.name,
        description: dto.description,
        calc_category: dto.calcCategory,
        calculator_type: dto.calculatorType,
        is_template: dto.isTemplate || false,
        is_public: dto.isPublic || false,
        template_category: dto.templateCategory,
        display_config: dto.displayConfig || {},
        associated_process_id: dto.associatedProcessId,
        version: 1,
      })
      .select()
      .single();

    if (calcError || !calculator) {
      this.logger.error(
        `Failed to create calculator: ${calcError?.message}`,
        'CalculatorsServiceV2',
      );
      throw new Error(calcError?.message || 'Failed to create calculator');
    }

    const calculatorId = calculator.id;

    let createdFields = [];
    if (dto.fields && dto.fields.length > 0) {
      const fieldsToInsert = dto.fields.map((field, index) => ({
        calculator_id: calculatorId,
        field_name: field.fieldName,
        display_label: field.displayLabel,
        field_type: field.fieldType,
        data_source: field.dataSource,
        source_table: field.sourceTable,
        source_field: field.sourceField,
        lookup_config: field.lookupConfig || {},
        default_value: field.defaultValue,
        unit: field.unit,
        min_value: field.minValue,
        max_value: field.maxValue,
        is_required: field.isRequired || false,
        validation_rules: field.validationRules || {},
        input_config: field.inputConfig || {},
        display_order: field.displayOrder !== undefined ? field.displayOrder : index,
        field_group: field.fieldGroup,
      }));

      const { data: fields, error: fieldsError } = await client
        .from('calculator_fields')
        .insert(fieldsToInsert)
        .select();

      if (fieldsError) {
        await client.from('calculators').delete().eq('id', calculatorId);
        this.logger.error(
          `Failed to create fields, rolling back: ${fieldsError.message}`,
          'CalculatorsServiceV2',
        );
        throw new Error(fieldsError.message);
      }

      createdFields = fields || [];
    }

    let createdFormulas = [];
    if (dto.formulas && dto.formulas.length > 0) {
      const formulasToInsert = dto.formulas.map((formula, index) => ({
        calculator_id: calculatorId,
        formula_name: formula.formulaName,
        display_label: formula.displayLabel,
        description: formula.description,
        formula_type: formula.formulaType || 'expression',
        formula_expression: formula.formulaExpression,
        visual_formula: formula.visualFormula || {},
        depends_on_fields: formula.dependsOnFields || [],
        depends_on_formulas: formula.dependsOnFormulas || [],
        output_unit: formula.outputUnit,
        decimal_places: formula.decimalPlaces || 2,
        display_format: formula.displayFormat || 'number',
        execution_order:
          formula.executionOrder !== undefined ? formula.executionOrder : index,
        display_in_results: formula.displayInResults !== false,
        is_primary_result: formula.isPrimaryResult || false,
        result_group: formula.resultGroup,
      }));

      const { data: formulas, error: formulasError } = await client
        .from('calculator_formulas')
        .insert(formulasToInsert)
        .select();

      if (formulasError) {
        await client.from('calculators').delete().eq('id', calculatorId);
        this.logger.error(
          `Failed to create formulas, rolling back: ${formulasError.message}`,
          'CalculatorsServiceV2',
        );
        throw new Error(formulasError.message);
      }

      createdFormulas = formulas || [];
    }

    return {
      ...calculator,
      fields: createdFields,
      formulas: createdFormulas,
    };
  }

  async update(
    id: string,
    dto: UpdateCalculatorDto,
    userId: string,
    accessToken: string,
  ) {
    this.logger.log(`Updating calculator: ${id}`, 'CalculatorsServiceV2');

    const client = this.databaseService.getClient(accessToken);

    const existing = await this.findOne(id, userId, accessToken);

    const updateData: any = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.calcCategory !== undefined) updateData.calc_category = dto.calcCategory;
    if (dto.calculatorType !== undefined) updateData.calculator_type = dto.calculatorType;
    if (dto.isTemplate !== undefined) updateData.is_template = dto.isTemplate;
    if (dto.isPublic !== undefined) updateData.is_public = dto.isPublic;
    if (dto.templateCategory !== undefined)
      updateData.template_category = dto.templateCategory;
    if (dto.displayConfig !== undefined) updateData.display_config = dto.displayConfig;
    if (dto.associatedProcessId !== undefined)
      updateData.associated_process_id = dto.associatedProcessId;

    updateData.version = (existing.version || 1) + 1;

    const { data: calculator, error: calcError } = await client
      .from('calculators')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (calcError || !calculator) {
      throw new NotFoundException(`Calculator not found: ${id}`);
    }

    let updatedFields = existing.fields || [];
    if (dto.fields !== undefined) {
      const fieldNames = dto.fields.map((f: any) => f.fieldName?.trim()).filter(Boolean);
      const uniqueNames = new Set(fieldNames);
      if (fieldNames.length !== uniqueNames.size) {
        const duplicates = fieldNames.filter(
          (name, index) => fieldNames.indexOf(name) !== index,
        );
        throw new BadRequestException(
          `Duplicate field names detected: ${duplicates.join(', ')}`,
        );
      }

      if (dto.fields.length > 0) {
        const fieldsToInsert = dto.fields.map((field: any, index: any) => ({
          calculator_id: id,
          field_name: field.fieldName?.trim(),
          display_label: field.displayLabel,
          field_type: field.fieldType,
          data_source: field.dataSource,
          source_table: field.sourceTable,
          source_field: field.sourceField,
          lookup_config: field.lookupConfig || {},
          default_value: field.defaultValue,
          unit: field.unit,
          min_value: field.minValue,
          max_value: field.maxValue,
          is_required: field.isRequired || false,
          validation_rules: field.validationRules || {},
          input_config: field.inputConfig || {},
          display_order: field.displayOrder !== undefined ? field.displayOrder : index,
          field_group: field.fieldGroup,
        }));

        const { data: fields, error: fieldsError } = await client.rpc(
          'replace_calculator_fields',
          {
            p_calculator_id: id,
            p_fields: fieldsToInsert,
          },
        );

        if (fieldsError) {
          this.logger.error(
            `Failed to update fields: ${fieldsError.message}`,
            'CalculatorsServiceV2',
          );
          throw new Error(fieldsError.message);
        }

        updatedFields = fields || [];
      } else {
        await client.from('calculator_fields').delete().eq('calculator_id', id);
        updatedFields = [];
      }
    }

    let updatedFormulas = existing.formulas || [];
    if (dto.formulas !== undefined) {
      if (dto.formulas.length > 0) {
        const formulasToInsert = dto.formulas.map((formula: any, index: any) => ({
          calculator_id: id,
          formula_name: formula.formulaName?.trim(),
          display_label: formula.displayLabel,
          description: formula.description,
          formula_type: formula.formulaType || 'expression',
          formula_expression: formula.formulaExpression,
          visual_formula: formula.visualFormula || {},
          depends_on_fields: formula.dependsOnFields || [],
          depends_on_formulas: formula.dependsOnFormulas || [],
          output_unit: formula.outputUnit,
          decimal_places: formula.decimalPlaces || 2,
          display_format: formula.displayFormat || 'number',
          execution_order:
            formula.executionOrder !== undefined ? formula.executionOrder : index,
          display_in_results: formula.displayInResults !== false,
          is_primary_result: formula.isPrimaryResult || false,
          result_group: formula.resultGroup,
        }));

        const { data: formulas, error: formulasError } = await client.rpc(
          'replace_calculator_formulas',
          {
            p_calculator_id: id,
            p_formulas: formulasToInsert,
          },
        );

        if (formulasError) {
          this.logger.error(
            `Failed to update formulas: ${formulasError.message}`,
            'CalculatorsServiceV2',
          );
          throw new Error(formulasError.message);
        }

        updatedFormulas = formulas || [];
      } else {
        await client.from('calculator_formulas').delete().eq('calculator_id', id);
        updatedFormulas = [];
      }
    }

    return {
      ...calculator,
      fields: updatedFields,
      formulas: updatedFormulas,
    };
  }

  async remove(id: string, userId: string, accessToken: string) {
    this.logger.log(`Deleting calculator: ${id}`, 'CalculatorsServiceV2');

    await this.findOne(id, userId, accessToken);

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('calculators')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(
        `Failed to delete calculator: ${error.message}`,
        'CalculatorsServiceV2',
      );
      throw new Error(error.message);
    }

    return { message: 'Calculator deleted successfully' };
  }

  async execute(
    id: string,
    dto: ExecuteCalculatorDto,
    userId: string,
    accessToken: string,
  ) {
    this.logger.log(`Executing calculator: ${id}`, 'CalculatorsServiceV2');

    const calculator = await this.findOne(id, userId, accessToken);
    const { formulas = [], fields = [] } = calculator;

    const startTime = Date.now();
    const rawResults: Record<string, any> = evaluateCalculatorFormulas(
      fields,
      formulas,
      dto.inputValues,
      {
        log: (m) => this.logger.log(m, 'CalculatorsServiceV2'),
        error: (m) => this.logger.error(m, 'CalculatorsServiceV2'),
        warn: (m) => this.logger.warn(m, 'CalculatorsServiceV2'),
      },
    ).results;
    const { _warnings, _gapReason, _internalReason, ...results } = rawResults as Record<
      string,
      any
    >;
    const warnings: string[] = [
      ...(_warnings ?? []),
      ...(_gapReason ? [_gapReason] : []),
    ];
    if (warnings.length > 0) {
      for (const w of warnings)
        this.logger.warn(`Calculator ${id}: ${w}`, 'CalculatorsServiceV2');
    }
    const duration = Date.now() - startTime;

    return {
      success: true,
      results,
      ...(warnings.length > 0 ? { warnings } : {}),
      durationMs: duration,
    };
  }

  async resolveSheetMetalLookup(tableName: string, params: Record<string, any>) {
    const client = this.databaseService.getPrivilegedClient(
      'reference-data: sm_lookup_stroke_rate, global shared',
    );

    switch (tableName) {
      case 'stroke_rate': {
        const tonnage = Number(params.tonnage);
        const complexity = String(params.complexity || 'simple').toLowerCase();
        const col =
          complexity === 'complex'
            ? 'eff_complex'
            : complexity === 'inter'
              ? 'eff_inter'
              : 'eff_simple';
        const { data, error } = await client
          .from('sm_lookup_stroke_rate')
          .select(`tonnage, ${col}`)
          .order('tonnage', { ascending: true });
        if (error || !data?.length) return { value: null };

        const atOrBelow = data.filter((r) => Number(r.tonnage) <= tonnage);
        const row = atOrBelow.length
          ? atOrBelow.reduce((best, r) =>
              Number(r.tonnage) > Number(best.tonnage) ? r : best,
            )
          : data[0];
        return { value: (row as any)[col], row };
      }

      case 'handling_time': {
        const weight = Number(params.weight_kg);
        const { data, error } = await client
          .from('sm_lookup_handling_time')
          .select('weight_max_kg, handling_min')
          .gte('weight_max_kg', weight)
          .order('weight_max_kg', { ascending: true })
          .limit(1)
          .single();
        if (error || !data) return { value: null };
        return { value: (data as any).handling_min, row: data };
      }

      case 'tool_setup': {
        const setupType = String(params.setup_type || 'press');
        const keyValue = Number(params.key_value);
        const { data, error } = await client
          .from('sm_lookup_tool_setup')
          .select('key_value, loading_time_min')
          .eq('setup_type', setupType)
          .order('key_value', { ascending: true });
        if (error || !data?.length) return { value: null };

        const atOrBelow = data.filter((r) => Number(r.key_value) <= keyValue);
        const row = atOrBelow.length
          ? atOrBelow.reduce((best, r) =>
              Number(r.key_value) > Number(best.key_value) ? r : best,
            )
          : data[0];
        return { value: (row as any).loading_time_min, row };
      }

      case 'laser_cut': {
        const material = String(params.material || '');
        const thickness = Number(params.thickness_mm);
        const laserPower = Number(params.laser_power_w);
        const technology: 'fiber' | 'co2' =
          params.machine_class === 'co2_laser' ? 'co2' : 'fiber';
        const { data, error } = await client
          .from('sm_lookup_laser_cut')
          .select(
            'material, thickness_mm, kerf_mm, laser_power_w, cutting_speed_m_per_min, pierce_time_min',
          )
          .eq('material', material)
          .eq('laser_technology', technology)
          .not('cutting_speed_m_per_min', 'is', null);
        if (error || !data?.length) return { value: null };

        const nearest = <T>(target: number, items: T[], key: (x: T) => number): T =>
          items.reduce(
            (best, x) =>
              Math.abs(key(x) - target) < Math.abs(key(best) - target) ? x : best,
            items[0],
          );

        const thicknesses = [...new Set(data.map((r) => Number(r.thickness_mm)))];
        const nearestThickness = nearest(thickness, thicknesses, (t) => t);
        const rowsAtThickness = data.filter(
          (r) => Number(r.thickness_mm) === nearestThickness,
        );
        if (!rowsAtThickness.length) return { value: null };

        const powers = rowsAtThickness.map((r) => Number(r.laser_power_w));
        const nearestPower = nearest(laserPower, powers, (p) => p);
        const row = rowsAtThickness.find((r) => Number(r.laser_power_w) === nearestPower);
        if (!row) return { value: null };

        return {
          value: (row as any).cutting_speed_m_per_min,
          kerf: (row as any).kerf_mm,
          row,
        };
      }

      case 'waterjet_cut': {
        const material = String(params.material || '');
        const thickness = Number(params.thickness_mm);
        const { data, error } = await client
          .from('sm_lookup_waterjet_cut')
          .select(
            'material, thickness_mm, kerf_mm, cutting_speed_mm_per_min, pierce_time_sec',
          )
          .eq('material', material)
          .not('cutting_speed_mm_per_min', 'is', null);
        if (error || !data?.length) return { value: null };

        const nearest = <T>(target: number, items: T[], key: (x: T) => number): T =>
          items.reduce(
            (best, x) =>
              Math.abs(key(x) - target) < Math.abs(key(best) - target) ? x : best,
            items[0],
          );

        const thicknesses = [...new Set(data.map((r) => Number(r.thickness_mm)))];
        const nearestThickness = nearest(thickness, thicknesses, (t) => t);
        const row = data.find((r) => Number(r.thickness_mm) === nearestThickness);
        if (!row) return { value: null };

        return {
          value: (row as any).cutting_speed_mm_per_min,
          kerf: (row as any).kerf_mm,
          row,
        };
      }

      case 'sampling_plan': {
        const batchSize = Number(params.batch_size);
        const level = Number(params.complexity_level || 1);
        const pctCol =
          level === 3
            ? 'sampling_pct_l3'
            : level === 2
              ? 'sampling_pct_l2'
              : 'sampling_pct_l1';
        const qtyCol =
          level === 3 ? 'sample_qty_l3' : level === 2 ? 'sample_qty_l2' : 'sample_qty_l1';
        const { data, error } = await client
          .from('sm_lookup_sampling_plan')
          .select(`batch_size_from, batch_size_to, ${pctCol}, ${qtyCol}`)
          .order('batch_size_from', { ascending: true });
        if (error || !data?.length) return { value: null };

        const inRange = data.find(
          (r) =>
            Number(r.batch_size_from) <= batchSize &&
            batchSize <= Number(r.batch_size_to),
        );
        const row =
          inRange ??
          (batchSize < Number(data[0].batch_size_from) ? data[0] : data[data.length - 1]);
        return {
          value: (row as any)[pctCol],
          sampleQty: (row as any)[qtyCol],
          row,
        };
      }

      case 'roll_forming': {
        const { data, error } = await client
          .from('sm_lookup_roll_forming')
          .select('line_speed_m_min, setup_time_min')
          .limit(1)
          .single();
        if (error || !data) return { value: null };
        return {
          value: (data as any).line_speed_m_min,
          setupTimeMin: (data as any).setup_time_min,
          row: data,
        };
      }

      default:
        return { value: null };
    }
  }

  async createField(
    calculatorId: string,
    dto: CreateFieldDto,
    userId: string,
    accessToken: string,
  ) {
    const client = this.databaseService.getClient(accessToken);
    await this.findOne(calculatorId, userId, accessToken);

    const { data, error } = await client
      .from('calculator_fields')
      .insert({
        calculator_id: calculatorId,
        field_name: dto.fieldName,
        display_label: dto.displayLabel,
        field_type: dto.fieldType,
        data_source: dto.dataSource,
        source_table: dto.sourceTable,
        source_field: dto.sourceField,
        lookup_config: dto.lookupConfig || {},
        default_value: dto.defaultValue,
        unit: dto.unit,
        min_value: dto.minValue,
        max_value: dto.maxValue,
        is_required: dto.isRequired || false,
        validation_rules: dto.validationRules || {},
        input_config: dto.inputConfig || {},
        display_order: dto.displayOrder || 0,
        field_group: dto.fieldGroup,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  async updateField(
    calculatorId: string,
    fieldId: string,
    dto: UpdateFieldDto,
    userId: string,
    accessToken: string,
  ) {
    const client = this.databaseService.getClient(accessToken);
    await this.findOne(calculatorId, userId, accessToken);

    const { data, error } = await client
      .from('calculator_fields')
      .update({
        field_name: dto.fieldName,
        display_label: dto.displayLabel,
        field_type: dto.fieldType,
        data_source: dto.dataSource,
        source_table: dto.sourceTable,
        source_field: dto.sourceField,
        lookup_config: dto.lookupConfig,
        default_value: dto.defaultValue,
        unit: dto.unit,
        min_value: dto.minValue,
        max_value: dto.maxValue,
        is_required: dto.isRequired,
        validation_rules: dto.validationRules,
        input_config: dto.inputConfig,
        display_order: dto.displayOrder,
        field_group: dto.fieldGroup,
      })
      .eq('id', fieldId)
      .eq('calculator_id', calculatorId)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  async removeField(
    calculatorId: string,
    fieldId: string,
    userId: string,
    accessToken: string,
  ) {
    const client = this.databaseService.getClient(accessToken);
    await this.findOne(calculatorId, userId, accessToken);

    const { error } = await client
      .from('calculator_fields')
      .delete()
      .eq('id', fieldId)
      .eq('calculator_id', calculatorId);

    if (error) throw new Error(error.message);
    return { message: 'Field deleted successfully' };
  }
}
