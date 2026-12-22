import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { DatabaseService } from '@/common/database/database.service';
import { UuidValidator } from '@/common/validators/uuid.validator';
import { ProductionProcessResponseDto } from '../dto/production-lot.dto';

@Injectable()
export class ProductionProcessService {
  private readonly logger = new Logger(ProductionProcessService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  async getProcessesByLot(
    lotId: string,
    userId: string,
  ): Promise<ProductionProcessResponseDto[]> {
    UuidValidator.validateUuid(lotId, 'Lot ID');

    const database = this.databaseService.getUserClient();

    const { data: lotData, error: lotError } = await database
      .from('production_lots')
      .select('id, created_by')
      .eq('id', lotId)
      .eq('created_by', userId)
      .single();

    if (lotError || !lotData) {
      throw new NotFoundException('Production lot not found or access denied');
    }

    const { data, error } = await database
      .from('production_processes')
      .select(
        `
        *,
        subtasks:process_subtasks(
          id,
          production_process_id,
          task_name,
          description,
          task_sequence,
          planned_start_date,
          planned_end_date,
          actual_start_date,
          actual_end_date,
          assigned_operator,
          operator_name,
          status,
          notes,
          created_at,
          updated_at,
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
      .order('process_sequence');

    if (error) {
      this.logger.error(`Failed to fetch processes for lot ${lotId}:`, error);
      throw new InternalServerErrorException(
        `Failed to fetch processes: ${error.message}`,
      );
    }

    const mappedData = (data || []).map((process) =>
      this.mapToProductionProcessResponse(process),
    );

    return mappedData;
  }

  private mapToProductionProcessResponse(data: any): ProductionProcessResponseDto {
    return {
      id: data.id,
      productionLotId: data.production_lot_id,
      processId: data.process_id,
      processSequence: data.process_sequence,
      processName: data.process_name,
      description: data.description,
      plannedStartDate: data.planned_start_date,
      plannedEndDate: data.planned_end_date,
      actualStartDate: data.actual_start_date,
      actualEndDate: data.actual_end_date,
      status: data.status,
      completionPercentage: data.completion_percentage,
      assignedDepartment: data.assigned_department,
      responsiblePerson: data.responsible_person,
      qualityCheckRequired: data.quality_check_required,
      qualityStatus: data.quality_status,
      remarks: data.remarks,
      subtasks:
        data.subtasks?.map((subtask: any) => ({
          id: subtask.id,
          productionProcessId: subtask.production_process_id,
          taskName: subtask.task_name,
          description: subtask.description,
          taskSequence: subtask.task_sequence,
          status: subtask.status,
          estimatedDurationHours: subtask.estimated_duration_hours,
          actualDurationHours: subtask.actual_duration_hours,
          assignedOperator: subtask.assigned_operator,
          qualityCheckRequired: subtask.quality_check_required,
          qualityCheckPassed: subtask.quality_check_passed,
          planned_start_date: subtask.planned_start_date,
          planned_end_date: subtask.planned_end_date,
          actual_start_date: subtask.actual_start_date,
          actual_end_date: subtask.actual_end_date,
          operator_name: subtask.operator_name,
          created_at: subtask.created_at,
          updated_at: subtask.updated_at,
          bom_requirements:
            subtask.bom_requirements?.map((req: any) => ({
              id: req.id,
              bom_item_id: req.bom_item_id,
              part_number: req.bom_item?.part_number,
              part_name: req.bom_item?.name || req.bom_item?.part_number,
              description: req.bom_item?.description,
              required_quantity: req.required_quantity,
              unit: req.unit,
              status: req.requirement_status,
            })) || [],
        })) || [],
    } as any;
  }
}
