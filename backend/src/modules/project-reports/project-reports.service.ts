import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { DatabaseService } from '@/common/database/database.service';
import {
  CreateBalloonDiagramDto,
  BalloonDiagramResponseDto,
  DiagramAnnotationDto,
  InspectionReportDto,
  InspectionDetailDto,
} from './dto/project-reports.dto';

@Injectable()
export class ProjectReportsService {
  private readonly logger = new Logger(ProjectReportsService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  private async assertProjectVisible(projectId: string): Promise<void> {
    const { data, error } = await this.databaseService
      .getUserClient()
      .from('projects')
      .select('id')
      .eq('id', projectId)
      .maybeSingle();
    if (error || !data) throw new NotFoundException('Project not found');
  }

  private async assertDiagramVisible(diagramId: string): Promise<void> {
    const { data, error } = await this.databaseService
      .getUserClient()
      .from('balloon_diagrams')
      .select('project_id')
      .eq('id', diagramId)
      .maybeSingle();
    if (error || !data) throw new NotFoundException('Balloon diagram not found');
    await this.assertProjectVisible(data.project_id);
  }

  async createBalloonDiagram(
    createDto: CreateBalloonDiagramDto,
    userId: string,
  ): Promise<BalloonDiagramResponseDto> {
    await this.assertProjectVisible(createDto.project_id);
    try {
      const database = this.databaseService.getUserClient();

      const { data, error } = await database
        .from('balloon_diagrams')
        .insert({
          ...createDto,
          created_by: userId,
        })
        .select(
          `
          *,
          annotations:diagram_annotations(
            *,
            bom_item:bom_items(
              name,
              part_number,
              material,
              quantity
            )
          )
        `,
        )
        .single();

      if (error) throw error;

      return this.transformBalloonDiagramResponse(data);
    } catch (error) {
      this.logger.error(
        `Failed to create balloon diagram: ${error.message}`,
        error.stack,
      );
      throw new BadRequestException('Failed to create balloon diagram');
    }
  }

  async getBalloonDiagrams(
    projectId: string,
    userId: string,
  ): Promise<BalloonDiagramResponseDto[]> {
    await this.assertProjectVisible(projectId);
    try {
      const database = this.databaseService.getUserClient();

      const { data, error } = await database
        .from('balloon_diagrams')
        .select(
          `
          *,
          annotations:diagram_annotations(
            *,
            bom_item:bom_items(
              name,
              part_number,
              material,
              quantity
            )
          )
        `,
        )
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });

      if (error) throw error;

      return data.map((diagram) => this.transformBalloonDiagramResponse(diagram));
    } catch (error) {
      this.logger.error(
        `Failed to fetch balloon diagrams: ${error.message}`,
        error.stack,
      );
      throw new BadRequestException('Failed to fetch balloon diagrams');
    }
  }

  async addAnnotation(
    diagramId: string,
    annotationDto: DiagramAnnotationDto,
    userId: string,
  ): Promise<any> {
    await this.assertDiagramVisible(diagramId);
    try {
      const database = this.databaseService.getUserClient();

      const { data, error } = await database
        .from('diagram_annotations')
        .insert({
          balloon_diagram_id: diagramId,
          ...annotationDto,
          created_by: userId,
        })
        .select(
          `
          *,
          bom_item:bom_items(
            part_name,
            part_number,
            material,
            quantity
          )
        `,
        )
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      this.logger.error(`Failed to add annotation: ${error.message}`, error.stack);
      throw new BadRequestException('Failed to add annotation');
    }
  }

  async updateAnnotation(
    diagramId: string,
    annotationId: string,
    annotationDto: DiagramAnnotationDto,
    userId: string,
  ): Promise<any> {
    await this.assertDiagramVisible(diagramId);
    try {
      const database = this.databaseService.getUserClient();

      const { data, error } = await database
        .from('diagram_annotations')
        .update({
          ...annotationDto,
          updated_at: new Date().toISOString(),
        })
        .eq('id', annotationId)
        .eq('balloon_diagram_id', diagramId)
        .select(
          `
          *,
          bom_item:bom_items(
            part_name,
            part_number,
            material,
            quantity
          )
        `,
        )
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      this.logger.error(`Failed to update annotation: ${error.message}`, error.stack);
      throw new BadRequestException('Failed to update annotation');
    }
  }

  async deleteAnnotation(
    diagramId: string,
    annotationId: string,
    userId: string,
  ): Promise<void> {
    await this.assertDiagramVisible(diagramId);
    try {
      const database = this.databaseService.getUserClient();

      const { error } = await database
        .from('diagram_annotations')
        .delete()
        .eq('id', annotationId)
        .eq('balloon_diagram_id', diagramId);

      if (error) throw error;
    } catch (error) {
      this.logger.error(`Failed to delete annotation: ${error.message}`, error.stack);
      throw new BadRequestException('Failed to delete annotation');
    }
  }

  async generateInspectionReport(
    projectId: string,
    userId: string,
    options: { partName?: string; drawingNumber?: string } = {},
  ): Promise<InspectionReportDto> {
    try {
      const database = this.databaseService.getUserClient();

      const { data: projectData, error: projectError } = await database
        .from('projects')
        .select('*')
        .eq('id', projectId)
        .single();

      if (projectError) throw projectError;
      if (!projectData) throw new NotFoundException('Project not found');

      const { data: inspectionData, error: inspectionError } = await database
        .from('quality_inspections')
        .select(
          `
          *,
          quality_inspection_results (*)
        `,
        )
        .eq('project_id', projectId)
        .eq('status', 'completed');

      if (inspectionError) throw inspectionError;

      const { data: balloonDiagram } = await database
        .from('balloon_diagrams')
        .select(
          `
          *,
          annotations:diagram_annotations(
            *,
            bom_item:bom_items(
              name,
              part_number,
              material,
              quantity
            )
          )
        `,
        )
        .eq('project_id', projectId)
        .limit(1)
        .single();

      const inspectionDetails: InspectionDetailDto[] = [];
      let serialNumber = 1;

      if (inspectionData && inspectionData.length > 0) {
        for (const inspection of inspectionData) {
          if (inspection.quality_inspection_results) {
            for (const result of inspection.quality_inspection_results) {
              const tolerance =
                typeof result.tolerance === 'number' ? result.tolerance : 0;
              inspectionDetails.push({
                s_no: serialNumber++,
                description: result.measurement_type || result.description || 'DIMENSION',
                specification:
                  result.expected_value != null
                    ? `${result.expected_value} ±${tolerance}`
                    : '',
                gt: tolerance,
                lt: -tolerance,
                uom: result.unit || 'mm',
                measurements:
                  result.actual_values ||
                  (result.actual_value != null ? [result.actual_value] : []),
                remarks:
                  result.result === 'pass' ? 'OK' : result.notes || 'Check required',
              });
            }
          }
        }
      }

      const latestInspection = [...(inspectionData || [])].sort((a, b) =>
        String(b.actual_end_date || b.updated_at || '').localeCompare(
          String(a.actual_end_date || a.updated_at || ''),
        ),
      )[0];
      const inspectedOn =
        latestInspection?.actual_end_date || latestInspection?.updated_at;

      const report: InspectionReportDto = {
        company_name: projectData.company_name || '',
        part_name: options.partName || projectData.name || '',
        part_number: projectData.part_number || '',
        drawing_no: options.drawingNumber || projectData.drawing_number || '',
        revision: projectData.revision || '',
        material: projectData.material || '',
        surface_treatment: projectData.surface_treatment || '',
        inspection_date: (inspectedOn
          ? new Date(inspectedOn)
          : new Date()
        ).toLocaleDateString('en-GB'),
        general_notes: [],
        inspection_details: inspectionDetails,
        raw_material: projectData.material || '',
        inspected_by: latestInspection?.inspector || '',
        approved_by: latestInspection?.approved_by_name || '',
        balloon_diagram: balloonDiagram
          ? this.transformBalloonDiagramResponse(balloonDiagram)
          : undefined,
      };

      return report;
    } catch (error) {
      this.logger.error(
        `Failed to generate inspection report: ${error.message}`,
        error.stack,
      );
      if (error instanceof NotFoundException) throw error;
      throw new BadRequestException('Failed to generate inspection report');
    }
  }

  async generateCompleteReport(projectId: string, userId: string): Promise<any> {
    try {
      const inspectionReport = await this.generateInspectionReport(projectId, userId);
      const balloonDiagrams = await this.getBalloonDiagrams(projectId, userId);

      return {
        balloon_drawing: {
          material: inspectionReport.material,
          surface_treatment: inspectionReport.surface_treatment,
          part_name: inspectionReport.part_name,
          drawing_no: inspectionReport.drawing_no,
          general_notes: inspectionReport.general_notes,
          section: '',
        },
        final_inspection_report: inspectionReport,
        balloon_diagrams: balloonDiagrams,
      };
    } catch (error) {
      this.logger.error(
        `Failed to generate complete report: ${error.message}`,
        error.stack,
      );
      throw new BadRequestException('Failed to generate complete report');
    }
  }

  private transformBalloonDiagramResponse(data: any): BalloonDiagramResponseDto {
    return {
      id: data.id,
      project_id: data.project_id,
      bom_id: data.bom_id,
      name: data.name,
      cad_file_path: data.cad_file_path,
      diagram_data: data.diagram_data,
      created_at: data.created_at,
      updated_at: data.updated_at,
      annotations: (data.annotations || []).map((annotation: any) => ({
        id: annotation.id,
        bom_item_id: annotation.bom_item_id,
        balloon_number: annotation.balloon_number,
        position_x: annotation.position_x,
        position_y: annotation.position_y,
        position_z: annotation.position_z,
        annotation_text: annotation.annotation_text,
        leader_line: annotation.leader_line,
        bom_item: annotation.bom_item
          ? {
              part_name: annotation.bom_item.name,
              part_number: annotation.bom_item.part_number,
              material: annotation.bom_item.material,
              quantity: annotation.bom_item.quantity,
            }
          : undefined,
      })),
    };
  }
}
