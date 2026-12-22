import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { FieldMappingService } from './services/field-mapping.service';
import { DatabaseService } from '../../common/database/database.service';
import { Logger } from '../../common/logger/logger.service';
import {
  CreateSupplierNominationDto,
  BomPartDto,
  UpdateVendorEvaluationDto,
  CreateEvaluationScoreDto,
  SupplierNominationDto,
  SupplierNominationSummaryDto,
  VendorEvaluationDto,
  NominationCriteriaDto,
  EvaluationScoreDto,
  NominationType,
  NominationStatus,
  VendorType,
  RiskLevel,
  Recommendation,
} from './dto/supplier-nomination.dto';
import { CostCompetencyAnalysisDto } from './dto/cost-competency.dto';
import {
  VendorRatingMatrixDto,
  BatchVendorRatingUpdateItemDto,
  UpdateVendorRatingDto,
  VendorRatingOverallScoresDto,
} from './dto/vendor-rating-matrix.dto';
import { PartWiseCostAnalysisService } from './services/part-wise-cost-analysis.service';
import {
  PartWiseCostAnalysisDto,
  PartWiseCostBaseDataDto,
  BulkUpdatePartWiseCostAnalysisDto,
} from './dto/part-wise-cost-analysis.dto';

@Injectable()
export class SupplierNominationsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
    private readonly fieldMapping: FieldMappingService,
    private readonly partWiseCostAnalysisService: PartWiseCostAnalysisService,
  ) {}

  async create(
    userId: string,
    createDto: CreateSupplierNominationDto,
    accessToken: string,
  ): Promise<SupplierNominationDto> {
    const client = this.databaseService.getClient(accessToken);

    try {
      const { data: nomination, error: nominationError } = await client
        .from('supplier_nomination_evaluations')
        .insert({
          user_id: userId,
          project_id: createDto.projectId,
          evaluation_group_id: createDto.evaluationGroupId,
          rfq_tracking_id: createDto.rfqTrackingId,
          nomination_name: createDto.nominationName,
          description: createDto.description,
          nomination_type: createDto.nominationType,
          status: NominationStatus.DRAFT,
        })
        .select()
        .single();

      if (nominationError) {
        throw new BadRequestException(
          `Failed to create nomination: ${nominationError.message}`,
        );
      }

      try {
        const { error: criteriaError } = await client.rpc(
          'initialize_nomination_evaluation_criteria',
          {
            p_nomination_evaluation_id: nomination.id,
            p_nomination_type: createDto.nominationType,
          },
        );

        if (criteriaError) {
          this.logger.warn(`Failed to initialize criteria: ${criteriaError.message}`);
        }
      } catch (criteriaError) {
        this.logger.warn(
          `Failed to call initialize criteria function: ${criteriaError.message}`,
        );
      }

      try {
        if (createDto.bomParts && createDto.bomParts.length > 0) {
          await this.createBomParts(nomination.id, createDto.bomParts, accessToken);
        }
        if (createDto.vendorIds && createDto.vendorIds.length > 0) {
          await this.createVendorEvaluations(
            nomination.id,
            createDto.vendorIds,
            accessToken,
          );
        }
      } catch (childError) {
        const { error: rollbackError } = await client
          .from('supplier_nomination_evaluations')
          .delete()
          .eq('id', nomination.id);
        if (rollbackError) {
          this.logger.error(
            `Failed to roll back nomination ${nomination.id}: ${rollbackError.message}`,
          );
          throw new InternalServerErrorException(
            `Failed to create nomination: ${childError.message}; the partly created nomination ${nomination.id} could not be removed`,
          );
        }
        throw childError;
      }

      return {
        id: nomination.id,
        nominationName: nomination.nomination_name,
        description: nomination.description,
        nominationType: nomination.nomination_type as NominationType,
        status: nomination.status as NominationStatus,
        projectId: nomination.project_id,
        evaluationGroupId: nomination.evaluation_group_id,
        rfqTrackingId: nomination.rfq_tracking_id,
        criteria: [],
        vendorEvaluations: [],
        bomParts: [],
        createdAt: nomination.created_at,
        updatedAt: nomination.updated_at,
        completedAt: nomination.completed_at,
        approvedAt: nomination.approved_at,
        approvedBy: nomination.approved_by,
      };
    } catch (error) {
      this.logger.error('Failed to create supplier nomination:', error);
      throw error;
    }
  }

  async findByProject(
    userId: string,
    projectId: string,
    accessToken: string,
  ): Promise<SupplierNominationSummaryDto[]> {
    const client = this.databaseService.getClient(accessToken);

    try {
      const { data, error } = await client
        .from('supplier_nomination_evaluations')
        .select(
          `
          id,
          nomination_name,
          nomination_type,
          status,
          created_at,
          vendor_nomination_evaluations (
            count
          ),
          supplier_nomination_bom_parts (
            count
          )
        `,
        )
        .eq('user_id', userId)
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });

      if (error) {
        throw new BadRequestException(`Failed to fetch nominations: ${error.message}`);
      }

      return (data || []).map((nomination) => ({
        id: nomination.id,
        nominationName: nomination.nomination_name,
        nominationType: nomination.nomination_type,
        status: nomination.status,
        vendorCount: nomination.vendor_nomination_evaluations?.length || 0,
        completionPercentage: this.calculateCompletionPercentage(nomination),
        bomPartsCount: nomination.supplier_nomination_bom_parts?.length || 0,
        createdAt: new Date(nomination.created_at),
      }));
    } catch (error) {
      this.logger.error('Failed to fetch nominations:', error);
      throw error;
    }
  }

  async findOne(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<SupplierNominationDto> {
    const client = this.databaseService.getClient(accessToken);

    try {
      const { data: basicNomination, error: basicError } = await client
        .from('supplier_nomination_evaluations')
        .select('*')
        .eq('id', nominationId)
        .eq('user_id', userId)
        .maybeSingle();

      if (basicError) {
        throw new InternalServerErrorException(
          `Failed to fetch nomination: ${basicError.message}`,
        );
      }
      if (!basicNomination) {
        throw new NotFoundException('Supplier nomination not found');
      }

      let nomination = basicNomination;

      const { data: criteria } = await client
        .from('nomination_evaluation_criteria')
        .select('*')
        .eq('nomination_evaluation_id', nominationId);

      const { data: vendorEvaluations } = await client
        .from('vendor_nomination_evaluations')
        .select('*')
        .eq('nomination_evaluation_id', nominationId);

      const { data: bomParts } = await client
        .from('supplier_nomination_bom_parts')
        .select('*')
        .eq('nomination_evaluation_id', nominationId);

      let allScores = [];
      if (vendorEvaluations && vendorEvaluations.length > 0) {
        const evaluationIds = vendorEvaluations.map((ve) => ve.id);
        const { data: scores } = await client
          .from('vendor_evaluation_scores')
          .select('*')
          .in('vendor_nomination_evaluation_id', evaluationIds);
        allScores = scores || [];
      }

      if (vendorEvaluations && vendorEvaluations.length > 0) {
        const vendorIds = vendorEvaluations.map(
          (evaluation: any) => evaluation.vendor_id,
        );
        const { data: vendors } = await client
          .from('vendors')
          .select('id, name, supplier_code')
          .in('id', vendorIds);

        vendorEvaluations.forEach((evaluation: any) => {
          const vendor = vendors?.find((v: any) => v.id === evaluation.vendor_id);
          evaluation.vendors = vendor || null;
          evaluation.vendor_evaluation_scores = allScores.filter(
            (s) => s.vendor_nomination_evaluation_id === evaluation.id,
          );
        });
      }

      nomination.nomination_evaluation_criteria = criteria || [];
      nomination.vendor_nomination_evaluations = vendorEvaluations || [];
      nomination.supplier_nomination_bom_parts = bomParts || [];

      return this.mapToNominationDto(nomination);
    } catch (error) {
      this.logger.error('Failed to fetch nomination:', error);
      throw error;
    }
  }

  async updateVendorEvaluation(
    userId: string,
    evaluationId: string,
    updateDto: UpdateVendorEvaluationDto,
    accessToken: string,
  ): Promise<VendorEvaluationDto> {
    const client = this.databaseService.getClient(accessToken);

    try {
      const { data: evaluation } = await client
        .from('vendor_nomination_evaluations')
        .select('nomination_evaluation_id')
        .eq('id', evaluationId)
        .single();

      if (!evaluation) {
        throw new NotFoundException('Vendor evaluation not found');
      }

      await this.verifyNominationOwnership(
        userId,
        evaluation.nomination_evaluation_id,
        accessToken,
      );

      const { data, error } = await client
        .from('vendor_nomination_evaluations')
        .update({
          vendor_type: updateDto.vendorType,
          recommendation: updateDto.recommendation,
          risk_level: updateDto.riskLevel,
          risk_mitigation_percentage: updateDto.riskMitigationPercentage,
          minor_nc_count: updateDto.minorNcCount,
          major_nc_count: updateDto.majorNcCount,
          capability_percentage: updateDto.capabilityPercentage,
          technical_feasibility_score: updateDto.technicalFeasibilityScore,
          evaluation_notes: updateDto.evaluationNotes,
          technical_discussion: updateDto.technicalDiscussion,
          updated_at: new Date().toISOString(),
        })
        .eq('id', evaluationId)
        .select()
        .single();

      if (data && data.vendor_id) {
        const { data: vendor } = await client
          .from('vendors')
          .select('id, name, supplier_code')
          .eq('id', data.vendor_id)
          .single();

        data.vendors = vendor || null;
      }

      if (error) {
        throw new BadRequestException(`Failed to update evaluation: ${error.message}`);
      }

      return this.mapToVendorEvaluationDto(data);
    } catch (error) {
      this.logger.error('Failed to update vendor evaluation:', error);
      throw error;
    }
  }

  async updateEvaluationScores(
    userId: string,
    evaluationId: string,
    scores: CreateEvaluationScoreDto[],
    accessToken: string,
  ): Promise<EvaluationScoreDto[]> {
    const client = this.databaseService.getClient(accessToken);

    try {
      const { data: evaluation } = await client
        .from('vendor_nomination_evaluations')
        .select('nomination_evaluation_id')
        .eq('id', evaluationId)
        .single();

      if (!evaluation) {
        throw new NotFoundException('Vendor evaluation not found');
      }

      await this.verifyNominationOwnership(
        userId,
        evaluation.nomination_evaluation_id,
        accessToken,
      );

      const { data: criteria } = await client
        .from('nomination_evaluation_criteria')
        .select('*')
        .eq('nomination_evaluation_id', evaluation.nomination_evaluation_id);

      const criteriaMap = new Map(criteria?.map((c) => [c.id, c]) || []);

      const scoreData = scores.map((score) => {
        const criterion = criteriaMap.get(score.criteriaId);
        const weightedScore = criterion
          ? (score.score * criterion.weight_percentage) / 100
          : 0;

        return {
          vendor_nomination_evaluation_id: evaluationId,
          criteria_id: score.criteriaId,
          score: score.score,
          max_possible_score: criterion?.max_score || 100,
          weighted_score: weightedScore,
          evidence_text: score.evidenceText,
          assessor_notes: score.assessorNotes,
          assessed_by: userId,
          assessed_at: new Date().toISOString(),
        };
      });

      await client
        .from('vendor_evaluation_scores')
        .delete()
        .eq('vendor_nomination_evaluation_id', evaluationId);

      const { data, error } = await client
        .from('vendor_evaluation_scores')
        .insert(scoreData)
        .select();

      if (error) {
        throw new BadRequestException(`Failed to update scores: ${error.message}`);
      }

      return data.map((score) => this.mapToScoreDto(score));
    } catch (error) {
      this.logger.error('Failed to update evaluation scores:', error);
      throw error;
    }
  }

  async addVendorsToNomination(
    userId: string,
    nominationId: string,
    vendorIds: string[],
    accessToken: string,
  ): Promise<VendorEvaluationDto[]> {
    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);
      return this.createVendorEvaluations(nominationId, vendorIds, accessToken);
    } catch (error) {
      this.logger.error('Failed to add vendors to nomination:', error);
      throw error;
    }
  }

  async completeNomination(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<SupplierNominationDto> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { error } = await client
        .from('supplier_nomination_evaluations')
        .update({
          status: NominationStatus.COMPLETED,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', nominationId);

      if (error) {
        throw new BadRequestException(`Failed to complete nomination: ${error.message}`);
      }

      return this.findOne(userId, nominationId, accessToken);
    } catch (error) {
      this.logger.error('Failed to complete nomination:', error);
      throw error;
    }
  }

  async update(
    userId: string,
    nominationId: string,
    updateDto: Partial<CreateSupplierNominationDto>,
    accessToken: string,
  ): Promise<SupplierNominationDto> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const updateData: any = {
        updated_at: new Date().toISOString(),
      };

      if (updateDto.nominationName) {
        updateData.nomination_name = updateDto.nominationName;
      }
      if (updateDto.description !== undefined) {
        updateData.description = updateDto.description;
      }
      if (updateDto.nominationType) {
        updateData.nomination_type = updateDto.nominationType;
      }

      const { error } = await client
        .from('supplier_nomination_evaluations')
        .update(updateData)
        .eq('id', nominationId);

      if (error) {
        throw new BadRequestException(`Failed to update nomination: ${error.message}`);
      }

      return this.findOne(userId, nominationId, accessToken);
    } catch (error) {
      this.logger.error('Failed to update nomination:', error);
      throw error;
    }
  }

  async remove(userId: string, nominationId: string, accessToken: string): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data: vendorEvaluations } = await client
        .from('vendor_nomination_evaluations')
        .select('id')
        .eq('nomination_evaluation_id', nominationId);

      if (vendorEvaluations && vendorEvaluations.length > 0) {
        const vendorEvaluationIds = vendorEvaluations.map((ve) => ve.id);

        const { error: scoresError } = await client
          .from('vendor_evaluation_scores')
          .delete()
          .in('vendor_nomination_evaluation_id', vendorEvaluationIds);

        if (scoresError) {
          this.logger.warn('Error deleting vendor scores:', scoresError.message);
        }
      }

      const { error: vendorError } = await client
        .from('vendor_nomination_evaluations')
        .delete()
        .eq('nomination_evaluation_id', nominationId);

      if (vendorError) {
        this.logger.warn('Error deleting vendor evaluations:', vendorError.message);
      }

      const { error: criteriaError } = await client
        .from('nomination_evaluation_criteria')
        .delete()
        .eq('nomination_evaluation_id', nominationId);

      if (criteriaError) {
        this.logger.warn('Error deleting criteria:', criteriaError.message);
      }

      const { error } = await client
        .from('supplier_nomination_evaluations')
        .delete()
        .eq('id', nominationId);

      if (error) {
        throw new BadRequestException(`Failed to delete nomination: ${error.message}`);
      }
    } catch (error) {
      this.logger.error('Failed to delete nomination:', error);
      throw error;
    }
  }

  private async createVendorEvaluations(
    nominationId: string,
    vendorIds: string[],
    accessToken: string,
  ): Promise<VendorEvaluationDto[]> {
    const client = this.databaseService.getClient(accessToken);

    const evaluationData = vendorIds.map((vendorId) => ({
      nomination_evaluation_id: nominationId,
      vendor_id: vendorId,
      vendor_type: VendorType.MANUFACTURER,
      risk_level: RiskLevel.MEDIUM,
      recommendation: Recommendation.PENDING,
    }));

    const { data, error } = await client
      .from('vendor_nomination_evaluations')
      .insert(evaluationData)
      .select();

    if (error) {
      throw new BadRequestException(
        `Failed to create vendor evaluations: ${error.message}`,
      );
    }

    if (data && data.length > 0) {
      const vendorIds = data.map((evaluation: any) => evaluation.vendor_id);
      const { data: vendors } = await client
        .from('vendors')
        .select('id, name, supplier_code')
        .in('id', vendorIds);

      if (vendors) {
        data.forEach((evaluation: any) => {
          const vendor = vendors.find((v: any) => v.id === evaluation.vendor_id);
          evaluation.vendors = vendor || null;
        });
      }
    }

    return data.map((evaluation) => this.mapToVendorEvaluationDto(evaluation));
  }

  private async verifyNominationOwnership(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    const { data } = await client
      .from('supplier_nomination_evaluations')
      .select('id')
      .eq('id', nominationId)
      .eq('user_id', userId)
      .single();

    if (!data) {
      throw new NotFoundException('Supplier nomination not found');
    }
  }

  private calculateCompletionPercentage(nomination: any): number {
    if (nomination.status === NominationStatus.COMPLETED) return 100;
    if (nomination.status === NominationStatus.APPROVED) return 100;
    if (nomination.status === NominationStatus.IN_PROGRESS) return 50;
    return 0;
  }

  private mapToNominationDto(data: any): SupplierNominationDto {
    return {
      id: data.id,
      nominationName: data.nomination_name,
      description: data.description,
      nominationType: data.nomination_type,
      projectId: data.project_id,
      evaluationGroupId: data.evaluation_group_id,
      rfqTrackingId: data.rfq_tracking_id,
      status: data.status,
      criteria: (data.nomination_evaluation_criteria || []).map((criteria: any) =>
        this.mapToCriteriaDto(criteria),
      ),
      vendorEvaluations: (data.vendor_nomination_evaluations || []).map(
        (evaluation: any) => this.mapToVendorEvaluationDto(evaluation),
      ),
      bomParts: (data.supplier_nomination_bom_parts || []).map((bomPart: any) =>
        this.mapToBomPartDto(bomPart),
      ),
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
      completedAt: data.completed_at ? new Date(data.completed_at) : undefined,
      approvedAt: data.approved_at ? new Date(data.approved_at) : undefined,
      approvedBy: data.approved_by,
    };
  }

  private mapToCriteriaDto(data: any): NominationCriteriaDto {
    return {
      id: data.id,
      criteriaName: data.criteria_name,
      criteriaCategory: data.criteria_category,
      weightPercentage: data.weight_percentage,
      maxScore: data.max_score,
      displayOrder: data.display_order,
      isMandatory: data.is_mandatory,
      createdAt: new Date(data.created_at),
    };
  }

  private mapToVendorEvaluationDto(data: any): VendorEvaluationDto {
    return {
      id: data.id,
      vendorId: data.vendor_id,
      vendorName: data.vendors?.name || 'Unknown Supplier',
      supplierCode: data.vendors?.supplier_code || '',
      vendorType: data.vendor_type,
      overallScore: data.overall_score || 0,
      overallRank: data.overall_rank,
      recommendation: data.recommendation,
      riskLevel: data.risk_level,
      riskMitigationPercentage: data.risk_mitigation_percentage || 0,
      minorNcCount: data.minor_nc_count || 0,
      majorNcCount: data.major_nc_count || 0,
      capabilityPercentage: data.capability_percentage || 0,
      technicalFeasibilityScore: data.technical_feasibility_score || 0,
      evaluationNotes: data.evaluation_notes,
      technicalDiscussion: data.technical_discussion,
      scores: (data.vendor_evaluation_scores || []).map((score: any) =>
        this.mapToScoreDto(score),
      ),
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
    };
  }

  private mapToScoreDto(data: any): EvaluationScoreDto {
    return {
      id: data.id,
      criteriaId: data.criteria_id,
      score: data.score,
      maxPossibleScore: data.max_possible_score,
      weightedScore: data.weighted_score,
      evidenceText: data.evidence_text,
      assessorNotes: data.assessor_notes,
      assessedAt: new Date(data.assessed_at),
    };
  }

  private mapToBomPartDto(data: any): BomPartDto {
    const vendorIds = (data.supplier_nomination_bom_part_vendors || []).map(
      (v: any) => v.vendor_id,
    );

    return {
      bomItemId: data.bom_item_id,
      bomItemName: data.bom_item_name,
      partNumber: data.part_number,
      material: data.material,
      quantity: data.quantity,
      vendorIds: vendorIds,
    };
  }

  private async createBomParts(
    nominationId: string,
    bomParts: any[],
    accessToken: string,
  ): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    for (const bomPart of bomParts) {
      const { data: bomPartRecord, error: bomPartError } = await client
        .from('supplier_nomination_bom_parts')
        .insert({
          nomination_evaluation_id: nominationId,
          bom_item_id: bomPart.bomItemId,
          bom_item_name: bomPart.bomItemName,
          part_number: bomPart.partNumber,
          material: bomPart.material,
          quantity: bomPart.quantity,
        })
        .select()
        .single();

      if (bomPartError) {
        throw new BadRequestException(
          `Failed to create BOM part: ${bomPartError.message}`,
        );
      }

      if (bomPart.vendorIds && bomPart.vendorIds.length > 0) {
        const vendorAssignments = bomPart.vendorIds.map((vendorId: string) => ({
          nomination_bom_part_id: bomPartRecord.id,
          vendor_id: vendorId,
        }));

        const { error: vendorError } = await client
          .from('supplier_nomination_bom_part_vendors')
          .insert(vendorAssignments);

        if (vendorError) {
          throw new BadRequestException(
            `Failed to assign vendors to BOM part: ${vendorError.message}`,
          );
        }
      }
    }
  }

  async getFactorWeights(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<{
    costFactor: number;
    developmentCostFactor: number;
    leadTimeFactor: number;
  }> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data, error } = await client.rpc('get_factor_weights', {
        p_nomination_evaluation_id: nominationId,
      });

      if (error) {
        throw new BadRequestException(`Failed to get factor weights: ${error.message}`);
      }

      const weights = data ?? {
        costFactor: 33.33,
        developmentCostFactor: 33.33,
        leadTimeFactor: 33.34,
      };

      return {
        costFactor: parseFloat(weights.costFactor ?? weights.cost_factor ?? 33.33),
        developmentCostFactor: parseFloat(
          weights.developmentCostFactor ?? weights.development_cost_factor ?? 33.33,
        ),
        leadTimeFactor: parseFloat(
          weights.leadTimeFactor ?? weights.lead_time_factor ?? 33.34,
        ),
      };
    } catch (error) {
      this.logger.error('Failed to get factor weights:', error);
      throw error;
    }
  }

  async getApprovedVendorsByBomPart(
    userId: string,
    bomPartId: string,
    projectId?: string,
    accessToken?: string,
  ): Promise<
    Array<{
      vendorId: string;
      vendorName: string;
      supplierCode?: string;
      nominationId: string;
      nominationName: string;
      overallScore: number;
      recommendation: string;
      approvalDate?: string;
    }>
  > {
    const client = this.databaseService.getUserClient(accessToken);

    try {
      let query = client
        .from('vendor_nomination_evaluations')
        .select(
          `
          vendor_id,
          overall_score,
          recommendation,
          updated_at,
          supplier_nomination_evaluations!inner (
            id,
            nomination_name,
            project_id,
            user_id
          ),
          vendors!inner (
            id,
            name,
            supplier_code
          )
        `,
        )
        .eq('supplier_nomination_evaluations.user_id', userId)
        .eq('recommendation', 'approved');

      if (projectId) {
        query = query.eq('supplier_nomination_evaluations.project_id', projectId);
      }

      const { data: evaluations, error } = await query;

      if (error) {
        throw new BadRequestException(`Failed to get approved vendors: ${error.message}`);
      }

      if (!evaluations || evaluations.length === 0) {
        return [];
      }

      const evaluationIds = evaluations.map(
        (evaluation: any) => evaluation.supplier_nomination_evaluations.id,
      );

      const { data: bomParts, error: bomPartsError } = await client
        .from('supplier_nomination_bom_parts')
        .select('nomination_evaluation_id, bom_item_id')
        .in('nomination_evaluation_id', evaluationIds)
        .eq('bom_item_id', bomPartId);

      if (bomPartsError) {
        throw new BadRequestException(
          `Failed to get BOM parts: ${bomPartsError.message}`,
        );
      }

      const evaluationIdsWithBomPart = new Set(
        bomParts?.map((bp) => bp.nomination_evaluation_id) || [],
      );

      const approvedVendors = evaluations
        .filter((evaluation: any) =>
          evaluationIdsWithBomPart.has(evaluation.supplier_nomination_evaluations.id),
        )
        .map((evaluation: any) => ({
          vendorId: evaluation.vendor_id,
          vendorName: evaluation.vendors?.name || 'Unknown Vendor',
          supplierCode: evaluation.vendors?.supplier_code,
          nominationId: evaluation.supplier_nomination_evaluations.id,
          nominationName: evaluation.supplier_nomination_evaluations.nomination_name,
          overallScore: evaluation.overall_score || 0,
          recommendation: evaluation.recommendation,
          approvalDate: evaluation.updated_at,
        }));

      return approvedVendors;
    } catch (error) {
      this.logger.error('Failed to get approved vendors by BOM part:', error);
      throw error;
    }
  }

  async getCostAnalysis(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<CostCompetencyAnalysisDto[]> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data: costAnalysis, error } = await client
        .from('cost_competency_analysis')
        .select(
          `
          id,
          nomination_evaluation_id,
          cost_component,
          base_value,
          base_payment_term,
          unit,
          is_ranking,
          sort_order,
          cost_competency_vendor_values (
            id,
            vendor_id,
            numeric_value,
            text_value
          )
        `,
        )
        .eq('nomination_evaluation_id', nominationId)
        .order('sort_order');

      if (error) {
        throw new BadRequestException(`Failed to get cost analysis: ${error.message}`);
      }

      return (
        costAnalysis?.map((analysis) => ({
          id: analysis.id,
          nominationEvaluationId: analysis.nomination_evaluation_id,
          costComponent: analysis.cost_component,
          baseValue: analysis.base_value,
          basePaymentTerm: analysis.base_payment_term,
          unit: analysis.unit,
          isRanking: analysis.is_ranking,
          sortOrder: analysis.sort_order,
          vendorValues:
            analysis.cost_competency_vendor_values?.map((vv) => ({
              id: vv.id,
              vendorId: vv.vendor_id,
              numericValue: vv.numeric_value,
              textValue: vv.text_value,
            })) || [],
        })) || []
      );
    } catch (error) {
      this.logger.error('Failed to get cost analysis:', error);
      throw error;
    }
  }

  async getCapabilityScores(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<any> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data, error } = await client.rpc('get_capability_data', {
        p_nomination_evaluation_id: nominationId,
      });

      if (error) {
        throw new BadRequestException(
          `Failed to get capability scores: ${error.message}`,
        );
      }

      const transformedData = (data || []).map((item: any) => ({
        id: item.criteria_id,
        criteria_id: item.criteria_id,
        criteria_name: item.criteria_name,
        max_score: item.max_score,
        sort_order: item.sort_order,
        vendor_scores: item.vendor_scores || {},
      }));

      return transformedData;
    } catch (error) {
      this.logger.error('Failed to get capability scores:', error);
      throw error;
    }
  }

  async initializeCapabilityScores(
    userId: string,
    nominationId: string,
    accessToken: string,
  ): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data: vendorEvaluations, error: vendorError } = await client
        .from('vendor_nomination_evaluations')
        .select('vendor_id')
        .eq('nomination_evaluation_id', nominationId);

      if (vendorError) {
        throw new BadRequestException(`Failed to get vendors: ${vendorError.message}`);
      }

      const vendorIds = vendorEvaluations?.map((v) => v.vendor_id) || [];

      if (vendorIds.length === 0) {
        throw new BadRequestException('No vendors found for this nomination');
      }

      const { error: initError } = await client.rpc('initialize_capability_criteria', {
        p_nomination_evaluation_id: nominationId,
        p_vendor_ids: vendorIds,
      });

      if (initError) {
        throw new BadRequestException(
          `Failed to initialize capability scores: ${initError.message}`,
        );
      }

      this.logger.log(
        `Initialized capability scores for nomination ${nominationId} with ${vendorIds.length} vendors`,
      );
    } catch (error) {
      this.logger.error('Failed to initialize capability scores:', error);
      throw error;
    }
  }

  private async verifyCriteriaBelongToNomination(
    nominationId: string,
    criteriaIds: string[],
    accessToken: string,
  ): Promise<void> {
    const wanted = Array.from(new Set(criteriaIds));
    if (wanted.length === 0) return;
    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('capability_criteria')
      .select('id')
      .eq('nomination_evaluation_id', nominationId)
      .in('id', wanted);
    if (error) {
      throw new InternalServerErrorException('Failed to verify the capability criteria');
    }
    if ((data ?? []).length !== wanted.length) {
      throw new NotFoundException('Capability criteria not found for this nomination');
    }
  }

  async updateCapabilityScore(
    userId: string,
    nominationId: string,
    criteriaId: string,
    vendorId: string,
    score: number,
    accessToken: string,
  ): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);
      await this.verifyCriteriaBelongToNomination(
        nominationId,
        [criteriaId],
        accessToken,
      );

      const { error } = await client.rpc('update_capability_score', {
        p_criteria_id: criteriaId,
        p_vendor_id: vendorId,
        p_score: score,
      });

      if (error) {
        throw new BadRequestException(
          `Failed to update capability score: ${error.message}`,
        );
      }

      this.logger.log(
        `Updated capability score for vendor ${vendorId}, criteria ${criteriaId}: ${score}`,
      );
    } catch (error) {
      this.logger.error('Failed to update capability score:', error);
      throw error;
    }
  }

  async batchUpdateCapabilityScores(
    userId: string,
    nominationId: string,
    updates: Array<{
      criteriaId: string;
      vendorId: string;
      score: number;
    }>,
    accessToken: string,
  ): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);
      await this.verifyCriteriaBelongToNomination(
        nominationId,
        updates.map((u) => u.criteriaId),
        accessToken,
      );

      for (const update of updates) {
        const { error } = await client.rpc('update_capability_score', {
          p_criteria_id: update.criteriaId,
          p_vendor_id: update.vendorId,
          p_score: update.score,
        });

        if (error) {
          throw new BadRequestException(
            `Failed to update capability score for criteria ${update.criteriaId}: ${error.message}`,
          );
        }
      }

      this.logger.log(
        `Batch updated ${updates.length} capability scores for nomination ${nominationId}`,
      );
    } catch (error) {
      this.logger.error('Failed to batch update capability scores:', error);
      throw error;
    }
  }

  async getVendorRatingMatrix(
    userId: string,
    nominationId: string,
    vendorId: string,
    accessToken: string,
  ): Promise<VendorRatingMatrixDto[]> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data, error } = await client
        .from('vendor_rating_matrix')
        .select('*')
        .eq('nomination_evaluation_id', nominationId)
        .eq('vendor_id', vendorId)
        .order('sort_order', { ascending: true });

      if (error) {
        throw new BadRequestException(`Failed to get rating matrix: ${error.message}`);
      }

      const transformedData = (data || []).map((item) => ({
        id: item.id,
        nomination_evaluation_id: item.nomination_evaluation_id,
        vendor_id: item.vendor_id,
        s_no: item.s_no,
        category: item.category,
        assessment_aspects: item.assessment_aspects,
        section_wise_capability_percent: item.section_wise_capability_percent,
        risk_mitigation_percent: item.risk_mitigation_percent,
        minor_nc: item.minor_nc,
        major_nc: item.major_nc,
        sort_order: item.sort_order,
        created_at: item.created_at,
        updated_at: item.updated_at,
      }));

      return transformedData;
    } catch (error) {
      this.logger.error('Failed to get vendor rating matrix:', error);
      throw error;
    }
  }

  async initializeVendorRatingMatrix(
    userId: string,
    nominationId: string,
    vendorId: string,
    accessToken: string,
  ): Promise<VendorRatingMatrixDto[]> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const existingData = await this.getVendorRatingMatrix(
        userId,
        nominationId,
        vendorId,
        accessToken,
      );

      if (existingData && existingData.length > 0) {
        return existingData;
      }

      const { error } = await client.rpc('initialize_vendor_rating_matrix', {
        p_nomination_evaluation_id: nominationId,
        p_vendor_id: vendorId,
      });

      if (error) {
        throw new BadRequestException(
          `Failed to initialize rating matrix: ${error.message}`,
        );
      }

      const newData = await this.getVendorRatingMatrix(
        userId,
        nominationId,
        vendorId,
        accessToken,
      );

      if (!newData || newData.length === 0) {
        throw new BadRequestException(
          'Failed to create rating matrix - please check database permissions and try again',
        );
      }

      return newData;
    } catch (error) {
      this.logger.error('Failed to initialize vendor rating matrix:', error);
      throw error;
    }
  }

  async updateVendorRatingItem(
    userId: string,
    nominationId: string,
    vendorId: string,
    ratingId: string,
    updateData: UpdateVendorRatingDto,
    accessToken: string,
  ): Promise<void> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const dbData: any = {};
      if (updateData.assessmentAspects !== undefined)
        dbData.assessment_aspects = updateData.assessmentAspects;
      if (updateData.sectionWiseCapabilityPercent !== undefined)
        dbData.section_wise_capability_percent = updateData.sectionWiseCapabilityPercent;
      if (updateData.riskMitigationPercent !== undefined)
        dbData.risk_mitigation_percent = updateData.riskMitigationPercent;
      if (updateData.minorNC !== undefined) dbData.minor_nc = updateData.minorNC;
      if (updateData.majorNC !== undefined) dbData.major_nc = updateData.majorNC;

      const { error } = await client
        .from('vendor_rating_matrix')
        .update(dbData)
        .eq('id', ratingId)
        .eq('nomination_evaluation_id', nominationId)
        .eq('vendor_id', vendorId);

      if (error) {
        throw new BadRequestException(`Failed to update rating item: ${error.message}`);
      }

      this.logger.log(`Updated rating item ${ratingId} for vendor ${vendorId}`);
    } catch (error) {
      this.logger.error('Failed to update vendor rating item:', error);
      throw error;
    }
  }

  async batchUpdateVendorRatingMatrix(
    userId: string,
    nominationId: string,
    vendorId: string,
    updates: BatchVendorRatingUpdateItemDto[],
    accessToken: string,
  ): Promise<VendorRatingMatrixDto[]> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      if (!updates || updates.length === 0) {
        throw new BadRequestException('No updates provided');
      }

      const { data: existingRecords, error: validateError } = await client
        .from('vendor_rating_matrix')
        .select('id')
        .eq('nomination_evaluation_id', nominationId)
        .eq('vendor_id', vendorId)
        .in(
          'id',
          updates.map((u) => u.id),
        );

      if (validateError) {
        throw new BadRequestException(
          `Failed to validate records: ${validateError.message}`,
        );
      }

      const existingIds = new Set(existingRecords?.map((r) => r.id) || []);
      const invalidIds = updates.filter((u) => !existingIds.has(u.id)).map((u) => u.id);

      if (invalidIds.length > 0) {
        throw new BadRequestException(`Invalid record IDs: ${invalidIds.join(', ')}`);
      }

      const validationErrors: string[] = [];
      updates.forEach((update, index) => {
        const validation = this.fieldMapping.validateVendorRatingFields(update);
        if (!validation.valid) {
          validationErrors.push(
            `Update ${index} has invalid fields: ${validation.invalidFields.join(', ')}`,
          );
        }
      });

      if (validationErrors.length > 0) {
        throw new BadRequestException(
          `Field validation failed: ${validationErrors.join('; ')}`,
        );
      }

      try {
        const { data: rpcResult, error: rpcError } = await client.rpc(
          'update_vendor_rating_matrix_batch',
          {
            p_nomination_evaluation_id: nominationId,
            p_vendor_id: vendorId,
            p_updates: JSON.stringify(updates),
          },
        );

        if (rpcError) {
          throw new BadRequestException(
            `Atomic batch update failed: ${rpcError.message}`,
          );
        }

        if (!rpcResult.success) {
          const errorMsg = `Batch update partially failed: ${rpcResult.updated_count}/${rpcResult.total_items} successful, ${rpcResult.error_count} errors`;

          if (rpcResult.updated_count === 0) {
            throw new BadRequestException(`All batch updates failed: ${errorMsg}`);
          }
        }
      } catch {
        const updatePromises = updates.map(async (update) => {
          try {
            const { dbFields } = this.fieldMapping.mapVendorRatingFields(update);

            const { error } = await client
              .from('vendor_rating_matrix')
              .update(dbFields)
              .eq('id', update.id)
              .eq('nomination_evaluation_id', nominationId)
              .eq('vendor_id', vendorId);

            if (error) {
              throw new Error(`Failed to update ${update.id}: ${error.message}`);
            }

            return { success: true, id: update.id };
          } catch (updateError) {
            throw updateError;
          }
        });

        const results = await Promise.allSettled(updatePromises);

        const successful = results.filter((r) => r.status === 'fulfilled').length;
        const failed = results.filter((r) => r.status === 'rejected');

        if (failed.length > 0) {
          const errors = failed.map(
            (r, i) => `Update ${i}: ${r.reason?.message || 'Unknown error'}`,
          );

          if (successful === 0) {
            throw new BadRequestException(`All updates failed: ${errors.join('; ')}`);
          }
        }
      }

      try {
        await client.rpc('calculate_vendor_rating_overall_scores', {
          p_nomination_evaluation_id: nominationId,
          p_vendor_id: vendorId,
        });
      } catch (scoreError) {
        this.logger.warn(`Failed to recalculate overall scores: ${scoreError.message}`);
      }

      return await this.getVendorRatingMatrix(
        userId,
        nominationId,
        vendorId,
        accessToken,
      );
    } catch (error) {
      this.logger.error('Failed to batch update vendor rating matrix:', error);

      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException ||
        error instanceof UnauthorizedException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      if (error?.message?.includes('permission denied')) {
        throw new ForbiddenException('Insufficient permissions to update rating matrix');
      }

      if (
        error?.message?.includes('not found') ||
        error?.message?.includes('does not exist')
      ) {
        throw new NotFoundException('Rating matrix or related records not found');
      }

      if (error?.message?.includes('constraint') || error?.message?.includes('unique')) {
        throw new ConflictException(
          'Data constraint violation - check for duplicate entries',
        );
      }

      if (error?.message?.includes('timeout') || error?.message?.includes('connection')) {
        throw new InternalServerErrorException(
          'Database connection error - please try again later',
        );
      }

      throw new InternalServerErrorException(
        'An unexpected error occurred during batch update',
      );
    }
  }

  async getVendorRatingOverallScores(
    userId: string,
    nominationId: string,
    vendorId: string,
    accessToken: string,
  ): Promise<VendorRatingOverallScoresDto> {
    const client = this.databaseService.getClient(accessToken);

    try {
      await this.verifyNominationOwnership(userId, nominationId, accessToken);

      const { data, error } = await client.rpc('get_vendor_rating_overall_scores', {
        p_nomination_evaluation_id: nominationId,
        p_vendor_id: vendorId,
      });

      if (error) {
        throw new BadRequestException(
          `Failed to calculate overall scores: ${error.message}`,
        );
      }

      this.logger.log('Raw overall scores response:', data);

      if (Array.isArray(data) && data.length > 0) {
        const row = data[0];
        return {
          sectionWiseCapability: parseFloat(row.sectionwisecapability) || 0,
          riskMitigation: parseFloat(row.riskmitigation) || 0,
          totalMinorNC: parseInt(row.totalminornc) || 0,
          totalMajorNC: parseInt(row.totalmajornc) || 0,
          totalRecords: parseInt(row.totalrecords) || 0,
        };
      }

      return {
        sectionWiseCapability: 0,
        riskMitigation: 0,
        totalMinorNC: 0,
        totalMajorNC: 0,
        totalRecords: 0,
      };
    } catch (error) {
      this.logger.error('Failed to get vendor rating overall scores:', error);
      throw error;
    }
  }

  async getPartWiseCostAnalysis(
    userId: string,
    nominationId: string,
    bomItemId: string,
    accessToken: string,
  ): Promise<{
    costAnalysis: PartWiseCostAnalysisDto[];
    baseData: PartWiseCostBaseDataDto | null;
  }> {
    await this.verifyNominationOwnership(userId, nominationId, accessToken);

    return this.partWiseCostAnalysisService.getPartWiseCostAnalysis(
      userId,
      nominationId,
      bomItemId,
      accessToken,
    );
  }

  async initializePartWiseCostAnalysis(
    userId: string,
    nominationId: string,
    bomItemId: string,
    accessToken: string,
  ): Promise<void> {
    await this.verifyNominationOwnership(userId, nominationId, accessToken);

    return this.partWiseCostAnalysisService.initializePartWiseCostAnalysis(
      userId,
      nominationId,
      bomItemId,
      accessToken,
    );
  }

  async bulkUpdatePartWiseCostAnalysis(
    userId: string,
    nominationId: string,
    bomItemId: string,
    updateDto: BulkUpdatePartWiseCostAnalysisDto,
    accessToken: string,
  ): Promise<{
    costAnalysis: PartWiseCostAnalysisDto[];
    baseData: PartWiseCostBaseDataDto | null;
  }> {
    await this.verifyNominationOwnership(userId, nominationId, accessToken);

    return this.partWiseCostAnalysisService.bulkUpdatePartWiseCostAnalysis(
      userId,
      nominationId,
      bomItemId,
      updateDto,
      accessToken,
    );
  }
}
