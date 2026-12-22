import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '@/common/database/database.service';
import {
  ProductionEntryResponseDto,
  WeeklySummaryDto,
} from '../dto/production-entry.dto';

@Injectable()
export class ProductionEntryService {
  constructor(private readonly databaseService: DatabaseService) {}

  private async assertLotVisible(lotId: string): Promise<void> {
    const database = this.databaseService.getUserClient();
    const { data, error } = await database
      .from('production_lots')
      .select('id')
      .eq('id', lotId)
      .maybeSingle();
    if (error || !data) {
      throw new NotFoundException(`Production lot with ID ${lotId} not found`);
    }
  }

  async getProductionEntryById(id: string): Promise<ProductionEntryResponseDto> {
    const database = this.databaseService.getUserClient();

    const { data, error } = await database
      .from('production_entries')
      .select(`*`)
      .eq('id', id)
      .single();

    if (error || !data) {
      throw new NotFoundException(`Production entry with ID ${id} not found`);
    }
    await this.assertLotVisible(data.lot_id).catch(() => {
      throw new NotFoundException(`Production entry with ID ${id} not found`);
    });

    return this.mapToResponseDto(data);
  }

  async deleteProductionEntry(id: string): Promise<void> {
    const database = this.databaseService.getUserClient();

    await this.getProductionEntryById(id);

    const { error } = await database.from('production_entries').delete().eq('id', id);

    if (error) {
      throw new Error(`Failed to delete production entry: ${error.message}`);
    }
  }

  async getWeeklySummary(lotId: string): Promise<WeeklySummaryDto[]> {
    await this.assertLotVisible(lotId);
    const database = this.databaseService.getUserClient();

    const { data, error } = await database
      .from('production_entries')
      .select('*')
      .eq('lot_id', lotId)
      .order('entry_date', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch weekly summary: ${error.message}`);
    }

    const weeklyData = new Map<string, any>();

    for (const entry of data || []) {
      const entryDate = new Date(entry.entry_date);
      const weekStart = new Date(entryDate);
      weekStart.setDate(entryDate.getDate() - entryDate.getDay());

      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);

      const weekKey = `${weekStart.getFullYear()}-W${Math.ceil(weekStart.getDate() / 7)}`;

      if (!weeklyData.has(weekKey)) {
        weeklyData.set(weekKey, {
          weekStart: weekStart.toISOString().split('T')[0],
          weekEnd: weekEnd.toISOString().split('T')[0],
          targetQuantity: 0,
          producedQuantity: 0,
          rejectedQuantity: 0,
          reworkQuantity: 0,
          totalDowntimeMinutes: 0,
        });
      }

      const weekData = weeklyData.get(weekKey);
      weekData.targetQuantity += entry.target_quantity || 0;
      weekData.producedQuantity += entry.produced_quantity || 0;
      weekData.rejectedQuantity += entry.rejected_quantity || 0;
      weekData.reworkQuantity += entry.rework_quantity || 0;
      weekData.totalDowntimeMinutes += entry.downtime_minutes || 0;
    }

    return Array.from(weeklyData.entries()).map(([weekKey, weekData]) => ({
      week: `${weekKey} (${weekData.weekStart} - ${weekData.weekEnd})`,
      weekStart: weekData.weekStart,
      weekEnd: weekData.weekEnd,
      targetQuantity: weekData.targetQuantity,
      producedQuantity: weekData.producedQuantity,
      rejectedQuantity: weekData.rejectedQuantity,
      reworkQuantity: weekData.reworkQuantity,
      totalDowntimeMinutes: weekData.totalDowntimeMinutes,
      efficiency:
        weekData.targetQuantity > 0
          ? Math.round((weekData.producedQuantity / weekData.targetQuantity) * 100)
          : 0,
    }));
  }

  private mapToResponseDto(data: any): ProductionEntryResponseDto {
    return {
      id: data.id,
      lotId: data.lot_id,
      processId: data.process_id,
      processName: data.process_name,
      entryDate: data.entry_date,
      shift: data.shift,
      targetQuantity: data.target_quantity,
      producedQuantity: data.produced_quantity,
      rejectedQuantity: data.rejected_quantity,
      reworkQuantity: data.rework_quantity,
      downtimeMinutes: data.downtime_minutes,
      downtimeReason: data.downtime_reason,
      qualityIssues: data.quality_issues,
      operatorNotes: data.operator_notes,
      enteredBy: 'Unknown',
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }
}
