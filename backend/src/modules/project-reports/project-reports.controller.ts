interface User {
  id: string;
  email: string;
  [key: string]: any;
}
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
  Logger,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { RequestAuthGuard } from '@/common/guards/request-auth.guard';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import {
  createResponse,
  ApiResponse as CustomApiResponse,
} from '@/common/dto/api-response.dto';
import { ProjectReportsService } from './project-reports.service';
import {
  CreateBalloonDiagramDto,
  BalloonDiagramResponseDto,
  InspectionReportDto,
  DiagramAnnotationDto,
} from './dto/project-reports.dto';
import { OrgRole } from '../../common/authz/authz-policy';
import { BelongsToModule } from '../../common/modules/optional-module';

@ApiTags('Project Reports')
@ApiBearerAuth()
@BelongsToModule('project-reports')
@OrgRole('member')
@Controller({ path: '', version: '1' })
@UseGuards(RequestAuthGuard)
export class ProjectReportsController {
  private readonly logger = new Logger(ProjectReportsController.name);

  constructor(private readonly projectReportsService: ProjectReportsService) {}

  private getUserId(user: any): string {
    if (!user?.id) {
      throw new UnauthorizedException('User ID not found in authenticated request');
    }
    return user.id;
  }

  @Post('balloon-diagrams')
  @ApiOperation({ summary: 'Create balloon diagram' })
  @ApiResponse({ status: 201, description: 'Balloon diagram created successfully' })
  async createBalloonDiagram(
    @Body() createDto: CreateBalloonDiagramDto,
    @CurrentUser() user: User,
  ): Promise<CustomApiResponse<BalloonDiagramResponseDto>> {
    try {
      this.logger.log(`Creating balloon diagram: ${createDto.name}`);
      const result = await this.projectReportsService.createBalloonDiagram(
        createDto,
        this.getUserId(user),
      );
      return createResponse(result);
    } catch (error) {
      this.logger.error(
        `Failed to create balloon diagram: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @OrgRole('viewer')
  @Get('project-reports/projects/:projectId/balloon-diagrams')
  @ApiOperation({ summary: 'Get balloon diagrams for project' })
  @ApiResponse({ status: 200, description: 'Balloon diagrams retrieved successfully' })
  async getBalloonDiagrams(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: User,
  ): Promise<CustomApiResponse<BalloonDiagramResponseDto[]>> {
    try {
      this.logger.log(`Fetching balloon diagrams for project ${projectId}`);
      const result = await this.projectReportsService.getBalloonDiagrams(
        projectId,
        this.getUserId(user),
      );
      return createResponse(result);
    } catch (error) {
      this.logger.error(
        `Failed to fetch balloon diagrams: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @Post('balloon-diagrams/:id/annotations')
  @ApiOperation({ summary: 'Add annotation to balloon diagram' })
  @ApiResponse({ status: 201, description: 'Annotation added successfully' })
  async addAnnotation(
    @Param('id', ParseUUIDPipe) diagramId: string,
    @Body() annotationDto: DiagramAnnotationDto,
    @CurrentUser() user: User,
  ): Promise<CustomApiResponse<any>> {
    const result = await this.projectReportsService.addAnnotation(
      diagramId,
      annotationDto,
      this.getUserId(user),
    );
    return createResponse(result);
  }

  @Put('balloon-diagrams/:diagramId/annotations/:annotationId')
  @ApiOperation({ summary: 'Update diagram annotation' })
  @ApiResponse({ status: 200, description: 'Annotation updated successfully' })
  async updateAnnotation(
    @Param('diagramId', ParseUUIDPipe) diagramId: string,
    @Param('annotationId', ParseUUIDPipe) annotationId: string,
    @Body() annotationDto: DiagramAnnotationDto,
    @CurrentUser() user: User,
  ): Promise<CustomApiResponse<any>> {
    const result = await this.projectReportsService.updateAnnotation(
      diagramId,
      annotationId,
      annotationDto,
      this.getUserId(user),
    );
    return createResponse(result);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete('balloon-diagrams/:diagramId/annotations/:annotationId')
  @ApiOperation({ summary: 'Delete diagram annotation' })
  @ApiResponse({ status: 200, description: 'Annotation deleted successfully' })
  async deleteAnnotation(
    @Param('diagramId', ParseUUIDPipe) diagramId: string,
    @Param('annotationId', ParseUUIDPipe) annotationId: string,
    @CurrentUser() user: User,
  ): Promise<CustomApiResponse<void>> {
    await this.projectReportsService.deleteAnnotation(
      diagramId,
      annotationId,
      this.getUserId(user),
    );
    return createResponse(undefined);
  }

  @OrgRole('viewer')
  @Get('project-reports/projects/:projectId/inspection-report')
  @ApiOperation({ summary: 'Generate inspection report for project' })
  @ApiResponse({ status: 200, description: 'Inspection report generated successfully' })
  async generateInspectionReport(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: User,
    @Query('partName') partName?: string,
    @Query('drawingNumber') drawingNumber?: string,
  ): Promise<CustomApiResponse<InspectionReportDto>> {
    try {
      this.logger.log(`Generating inspection report for project ${projectId}`);
      const result = await this.projectReportsService.generateInspectionReport(
        projectId,
        this.getUserId(user),
        { partName, drawingNumber },
      );
      return createResponse(result);
    } catch (error) {
      this.logger.error(
        `Failed to generate inspection report: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  @OrgRole('viewer')
  @Get('project-reports/projects/:projectId/full-report')
  @ApiOperation({
    summary: 'Generate complete project report with balloon diagram and inspection',
  })
  @ApiResponse({ status: 200, description: 'Complete report generated successfully' })
  async generateCompleteReport(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: User,
  ): Promise<CustomApiResponse<any>> {
    try {
      this.logger.log(`Generating complete project report for project ${projectId}`);
      const result = await this.projectReportsService.generateCompleteReport(
        projectId,
        this.getUserId(user),
      );
      return createResponse(result);
    } catch (error) {
      this.logger.error(
        `Failed to generate complete report: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }
}
