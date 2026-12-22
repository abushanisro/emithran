import {
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { UserDirectory } from '../../common/database/user-directory';
import { DatabaseService } from '@/common/database/database.service';
import { CreateProjectDto, UpdateProjectDto, QueryProjectsDto } from './dto/projects.dto';
import { ProjectResponseDto, ProjectListResponseDto } from './dto/project-response.dto';
import {
  AddTeamMemberDto,
  UpdateTeamMemberDto,
  TeamMemberResponseDto,
  TeamMembersListResponseDto,
  TeamMemberRole,
} from './dto/project-team-member.dto';
import { ProjectsRepository } from './projects.repository';
import { ExchangeRateService } from '../../common/exchange-rate/exchange-rate.service';
import { ROLLUP_REPORTING_CURRENCY } from '../bom-items/costing/shared/core/persisted-currency-contract';
import { loadBomTotals, readAllRows } from '../boms/bom-totals';
import { pickMainBoms } from './project-main-bom';
import { pickThumbnailItems } from './project-thumbnail';

const NOT_AN_ORG_MEMBER =
  'No member of this organization with that email or user id. Invite them to the organization first.';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly projectsRepository: ProjectsRepository,
    private readonly exchangeRates: ExchangeRateService,
    private readonly directory: UserDirectory,
  ) {}

  async findAll(
    query: QueryProjectsDto,
    userId: string,
    accessToken?: string,
  ): Promise<ProjectListResponseDto> {
    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to access projects.',
      );
    }

    try {
      this.logger.log(`Fetching projects for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);
      const options = {
        page: query.page || 1,
        limit: query.limit || 10,
        orderBy: 'updated_at',
        ascending: false,
      };

      let result;

      if (query.search && query.status) {
        const searchResult = await this.projectsRepository.findBySearch(
          client,
          query.search,
          options,
        );
        result = {
          ...searchResult,
          data: searchResult.data.filter((project) => project.status === query.status),
        };
        result.total = result.data.length;
      } else if (query.search) {
        result = await this.projectsRepository.findBySearch(
          client,
          query.search,
          options,
        );
      } else if (query.status) {
        result = await this.projectsRepository.findByStatus(
          client,
          query.status,
          options,
        );
      } else {
        result = await this.projectsRepository.findAll(client, options);
      }

      const projects = result.data.map((row) => ProjectResponseDto.fromDatabase(row));

      if (projects.length > 0) {
        const projectIds = projects.map((p) => p.id);
        const statsMap = await this.computeProjectsAggregates(
          client,
          projectIds,
          accessToken,
        );
        for (const p of projects) {
          const stats = statsMap.get(p.id);
          if (stats) {
            p.bomCount = stats.bomCount;
            p.bomItemCount = stats.bomItemCount;
            p.actualCost = stats.actualCost;
          }
        }
        const [owners, thumbnails, mainBoms] = await Promise.all([
          this.ownerNames(projects.map((p) => p.ownerId)),
          this.projectThumbnails(client, projectIds),
          this.projectMainBoms(client, projectIds),
        ]);
        for (const p of projects) {
          const mainBom = mainBoms.get(p.id);
          if (mainBom) p.mainBomId = mainBom;
          const owner = p.ownerId ? owners.get(p.ownerId) : undefined;
          if (owner) p.ownerName = owner;
          const thumbnail = thumbnails.get(p.id);
          if (thumbnail) p.thumbnailUrl = thumbnail;
        }
      }

      return {
        projects,
        total: result.total,
        page: result.page,
        limit: result.limit,
      };
    } catch (error) {
      this.logger.error('Error fetching projects:', error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException('You do not have permission to access projects.');
      }

      if (error instanceof BadRequestException || error instanceof ForbiddenException) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to retrieve projects. Please try again or contact support if the problem persists.',
      );
    }
  }

  async findOne(
    id: string,
    userId: string,
    accessToken?: string,
  ): Promise<ProjectResponseDto> {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Please provide a valid project ID.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to access project details.',
      );
    }

    try {
      this.logger.log(`Fetching project: ${id} for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);
      const project = await this.projectsRepository.findById(client, id);
      const dto = ProjectResponseDto.fromDatabase(project);
      const stats = (await this.computeProjectsAggregates(client, [id], accessToken)).get(
        id,
      );
      if (stats) {
        dto.bomCount = stats.bomCount;
        dto.bomItemCount = stats.bomItemCount;
        dto.actualCost = stats.actualCost;
      }
      return dto;
    } catch (error) {
      this.logger.error(`Error fetching project ${id}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to access this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to retrieve project details. Please try again or contact support if the problem persists.',
      );
    }
  }

  async create(
    createProjectDto: CreateProjectDto,
    userId: string,
    accessToken?: string,
    organizationId?: string,
  ): Promise<ProjectResponseDto> {
    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to create a project.',
      );
    }

    try {
      this.logger.log(`Creating project for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);

      const nameExists = await this.projectsRepository.isNameExists(
        client,
        createProjectDto.name,
      );
      if (nameExists) {
        throw new ConflictException(
          'A project with this name already exists. Please choose a different name.',
        );
      }

      const getCurrencyByCountry = (country?: string): string => {
        if (!country) return 'USD';
        const countryLower = country.toLowerCase();

        if (countryLower.includes('india')) return 'INR';
        if (countryLower.includes('united states') || countryLower.includes('usa'))
          return 'USD';
        if (countryLower.includes('united kingdom') || countryLower.includes('uk'))
          return 'GBP';
        if (
          [
            'germany',
            'france',
            'italy',
            'spain',
            'netherlands',
            'belgium',
            'austria',
            'portugal',
            'finland',
            'ireland',
            'luxembourg',
            'slovenia',
            'slovakia',
            'estonia',
            'latvia',
            'lithuania',
            'malta',
            'cyprus',
          ].some((eu) => countryLower.includes(eu))
        ) {
          return 'EUR';
        }

        return 'USD';
      };

      const projectData = {
        name: createProjectDto.name,
        description: createProjectDto.description,
        status: createProjectDto.status || 'draft',
        country: createProjectDto.country,
        state: createProjectDto.state,
        city: createProjectDto.city,
        industry: createProjectDto.industry,
        estimated_annual_volume: createProjectDto.estimatedAnnualVolume,
        target_bom_cost: createProjectDto.targetBomCost,
        target_bom_cost_currency:
          createProjectDto.targetBomCostCurrency ||
          getCurrencyByCountry(createProjectDto.country),
      };

      const project = await this.projectsRepository.create(
        client,
        projectData,
        userId,
        organizationId,
      );
      return ProjectResponseDto.fromDatabase(project);
    } catch (error) {
      this.logger.error('Error creating project:', error.message);

      if (error.message?.includes('duplicate key value')) {
        throw new ConflictException(
          'A project with this name already exists. Please choose a different name.',
        );
      }

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException('You do not have permission to create projects.');
      }

      if (
        error instanceof ConflictException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to create project. Please try again or contact support if the problem persists.',
      );
    }
  }

  async update(
    id: string,
    updateProjectDto: UpdateProjectDto,
    userId: string,
    accessToken?: string,
  ): Promise<ProjectResponseDto> {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Please provide a valid project ID.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to update a project.',
      );
    }

    try {
      this.logger.log(`Updating project: ${id} for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);

      if (updateProjectDto.name) {
        const nameExists = await this.projectsRepository.isNameExists(
          client,
          updateProjectDto.name,
          id,
        );
        if (nameExists) {
          throw new ConflictException(
            'A project with this name already exists. Please choose a different name.',
          );
        }
      }

      const getCurrencyByCountry = (country?: string): string => {
        if (!country) return 'USD';
        const countryLower = country.toLowerCase();

        if (countryLower.includes('india')) return 'INR';
        if (countryLower.includes('united states') || countryLower.includes('usa'))
          return 'USD';
        if (countryLower.includes('united kingdom') || countryLower.includes('uk'))
          return 'GBP';
        if (
          [
            'germany',
            'france',
            'italy',
            'spain',
            'netherlands',
            'belgium',
            'austria',
            'portugal',
            'finland',
            'ireland',
            'luxembourg',
            'slovenia',
            'slovakia',
            'estonia',
            'latvia',
            'lithuania',
            'malta',
            'cyprus',
          ].some((eu) => countryLower.includes(eu))
        ) {
          return 'EUR';
        }

        return 'USD';
      };

      const updateData = {
        name: updateProjectDto.name,
        description: updateProjectDto.description,
        status: updateProjectDto.status,
        country: updateProjectDto.country,
        state: updateProjectDto.state,
        city: updateProjectDto.city,
        industry: updateProjectDto.industry,
        estimated_annual_volume: updateProjectDto.estimatedAnnualVolume,
        target_bom_cost: updateProjectDto.targetBomCost,
        target_bom_cost_currency:
          updateProjectDto.targetBomCostCurrency ||
          (updateProjectDto.country
            ? getCurrencyByCountry(updateProjectDto.country)
            : undefined),
        updated_at: new Date().toISOString(),
      };

      Object.keys(updateData).forEach((key) => {
        if ((updateData as any)[key] === undefined) {
          delete (updateData as any)[key];
        }
      });

      const project = await this.projectsRepository.update(client, id, updateData);
      return ProjectResponseDto.fromDatabase(project);
    } catch (error) {
      this.logger.error(`Error updating project ${id}:`, error.message);

      if (error.message?.includes('duplicate key value')) {
        throw new ConflictException(
          'A project with this name already exists. Please choose a different name.',
        );
      }

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to update this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to update project. Please try again or contact support if the problem persists.',
      );
    }
  }

  async remove(id: string, userId: string, accessToken?: string) {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Please provide a valid project ID.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to delete a project.',
      );
    }

    try {
      this.logger.log(`Deleting project: ${id} for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);
      await this.projectsRepository.delete(client, id);

      return {
        message: 'Project and all associated data have been permanently deleted.',
      };
    } catch (error) {
      this.logger.error(`Error deleting project ${id}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to delete this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to delete project. Please try again or contact support if the problem persists.',
      );
    }
  }

  async getCostAnalysis(id: string, userId: string, accessToken?: string) {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Please provide a valid project ID.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to access cost analysis.',
      );
    }

    try {
      this.logger.log(`Fetching cost analysis for project: ${id} for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);
      const project = await this.projectsRepository.findById(client, id);

      const { data: bomData, error: bomError } = await client
        .from('boms')
        .select(
          `
          total_material_cost,
          total_material_cost_inr,
          total_labor_cost,
          total_overhead_cost
        `,
        )
        .eq('project_id', id)
        .maybeSingle();

      if (bomError) {
        this.logger.warn(
          `Error fetching BOM data for cost analysis: ${bomError.message}`,
        );
      }

      const targetCost = Number(project.target_bom_cost) || 0;
      const currency = project.target_bom_cost_currency || ROLLUP_REPORTING_CURRENCY;
      const actualCost =
        (await this.computeProjectsAggregates(client, [id], accessToken, currency)).get(
          id,
        )?.actualCost ?? null;

      return {
        projectId: id,
        targetBomCost: targetCost,
        actualBomCost: actualCost,
        costVariance: actualCost == null ? null : actualCost - targetCost,
        costVariancePercentage:
          actualCost == null
            ? null
            : targetCost > 0
              ? (((actualCost - targetCost) / targetCost) * 100).toFixed(2)
              : '0',
        currency,
        estimatedAnnualVolume: project.estimated_annual_volume || 0,
        costBreakdown: {
          materials: bomData?.total_material_cost || 0,
          labor: bomData?.total_labor_cost || 0,
          overhead: bomData?.total_overhead_cost || 0,
        },
        message: 'Cost analysis retrieved successfully',
      };
    } catch (error) {
      this.logger.error(`Error getting cost analysis for project ${id}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to access cost analysis for this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to retrieve cost analysis. Please try again or contact support if the problem persists.',
      );
    }
  }

  private async projectMainBoms(
    client: ReturnType<DatabaseService['getUserClient']>,
    projectIds: string[],
  ): Promise<Map<string, string>> {
    try {
      const boms = await readAllRows<{
        id: string;
        project_id: string;
        created_at: string;
        bom_items: Array<{ count: number }> | null;
      }>((from, to) =>
        client
          .from('boms')
          .select('id, project_id, created_at, bom_items(count)', { count: 'exact' })
          .in('project_id', projectIds)
          .order('id')
          .range(from, to),
      );
      const withAssembly = new Set<string>();
      for (let start = 0; start < boms.length; start += 200) {
        const rows = await readAllRows<{ id: string; bom_id: string }>((from, to) =>
          client
            .from('bom_items')
            .select('id, bom_id', { count: 'exact' })
            .in(
              'bom_id',
              boms.slice(start, start + 200).map((bom) => bom.id),
            )
            .eq('item_type', 'assembly')
            .order('id')
            .range(from, to),
        );
        rows.forEach((row) => withAssembly.add(row.bom_id));
      }
      return pickMainBoms(
        boms.map((bom) => ({
          id: bom.id,
          projectId: bom.project_id,
          createdAt: bom.created_at,
          itemCount: bom.bom_items?.[0]?.count ?? 0,
          hasAssembly: withAssembly.has(bom.id),
        })),
      );
    } catch (error) {
      this.logger.warn(
        `Project main BOMs not read: ${error instanceof Error ? error.message : String(error)}`,
      );
      return new Map();
    }
  }

  private async ownerNames(
    ownerIds: ReadonlyArray<string | undefined>,
  ): Promise<Map<string, string>> {
    try {
      const found = await this.directory.findByIds(
        ownerIds.filter((id): id is string => !!id),
      );
      return new Map(
        [...found].flatMap(([id, user]) => {
          const name = user.fullName?.trim() || user.email;
          return name ? [[id, name] as const] : [];
        }),
      );
    } catch (error) {
      this.logger.warn(
        `Project owners not read: ${error instanceof Error ? error.message : String(error)}`,
      );
      return new Map();
    }
  }

  private async projectThumbnails(
    client: ReturnType<DatabaseService['getUserClient']>,
    projectIds: string[],
  ): Promise<Map<string, string>> {
    try {
      const boms = await readAllRows<{ id: string; project_id: string }>((from, to) =>
        client
          .from('boms')
          .select('id, project_id', { count: 'exact' })
          .in('project_id', projectIds)
          .order('id')
          .range(from, to),
      );
      const projectOf = new Map(boms.map((bom) => [bom.id, bom.project_id]));
      const drawn: Array<{
        id: string;
        projectId: string;
        itemType: string;
        createdAt: string;
      }> = [];
      const bomIds = [...projectOf.keys()];
      for (let start = 0; start < bomIds.length; start += 200) {
        const rows = await readAllRows<{
          id: string;
          bom_id: string;
          item_type: string;
          created_at: string;
        }>((from, to) =>
          client
            .from('bom_items')
            .select('id, bom_id, item_type, created_at', { count: 'exact' })
            .in('bom_id', bomIds.slice(start, start + 200))
            .like('thumbnail_url', 'data:image/png%')
            .order('id')
            .range(from, to),
        );
        for (const row of rows)
          drawn.push({
            id: row.id,
            projectId: projectOf.get(row.bom_id) ?? '',
            itemType: row.item_type,
            createdAt: row.created_at,
          });
      }
      const chosen = pickThumbnailItems(drawn.filter((item) => item.projectId));
      if (chosen.size === 0) return new Map();
      const { data, error } = await client
        .from('bom_items')
        .select('id, thumbnail_url')
        .in('id', [...chosen.values()]);
      if (error) throw new Error(error.message);
      const pictureOf = new Map(
        (data ?? []).map((row: { id: string; thumbnail_url: string | null }) => [
          row.id,
          row.thumbnail_url,
        ]),
      );
      return new Map(
        [...chosen].flatMap(([projectId, itemId]) => {
          const picture = pictureOf.get(itemId);
          return picture ? [[projectId, picture] as const] : [];
        }),
      );
    } catch (error) {
      this.logger.warn(
        `Project thumbnails not read: ${error instanceof Error ? error.message : String(error)}`,
      );
      return new Map();
    }
  }

  private async computeProjectsAggregates(
    client: ReturnType<DatabaseService['getUserClient']>,
    projectIds: string[],
    accessToken?: string,
    reportingCurrency = ROLLUP_REPORTING_CURRENCY,
  ): Promise<
    Map<string, { bomCount: number; bomItemCount: number; actualCost: number | null }>
  > {
    const resultMap = new Map(
      projectIds.map((id) => [
        id,
        { bomCount: 0, bomItemCount: 0, actualCost: 0 as number | null },
      ]),
    );
    if (!projectIds.length) return resultMap;
    try {
      const bomRows = await readAllRows<{ id: string; project_id: string }>((from, to) =>
        client
          .from('boms')
          .select('id, project_id', { count: 'exact' })
          .in('project_id', projectIds)
          .order('id')
          .range(from, to),
      );
      const totals = await loadBomTotals(
        client,
        bomRows.map((bom) => bom.id),
        (organizationId) =>
          this.exchangeRates.getSnapshot(accessToken ?? null, organizationId),
        (message) => this.logger.warn(message),
        reportingCurrency,
      );
      for (const bom of bomRows) {
        const stats = resultMap.get(bom.project_id)!;
        const total = totals.get(bom.id)!;
        stats.bomCount++;
        stats.bomItemCount += total.itemCount;
        stats.actualCost =
          stats.actualCost == null || total.totalCost == null
            ? null
            : stats.actualCost + total.totalCost;
      }
    } catch (error) {
      this.logger.warn(
        `Project totals unavailable: ${error instanceof Error ? error.message : 'read failed'}`,
      );
      for (const stats of resultMap.values()) stats.actualCost = null;
    }
    return resultMap;
  }

  private async activeOrgMemberIds(
    client: ReturnType<DatabaseService['getUserClient']>,
    organizationId: string | null | undefined,
    userIds: string[],
  ): Promise<Set<string>> {
    const unique = [...new Set(userIds.filter(Boolean))];
    if (!organizationId || unique.length === 0) return new Set();
    const { data, error } = await client
      .from('organization_members')
      .select('user_id')
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .in('user_id', unique);
    if (error)
      throw new Error(`Could not check organization membership: ${error.message}`);
    return new Set(
      ((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id),
    );
  }

  async getTeamMembers(
    id: string,
    userId: string,
    accessToken?: string,
  ): Promise<TeamMembersListResponseDto> {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Please provide a valid project ID.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to access team members.',
      );
    }

    try {
      this.logger.log(`Fetching team members for project: ${id} for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);

      const project = await this.projectsRepository.findById(client, id);

      let teamMembers: any[] = [];
      let error: any = null;

      try {
        let result;
        try {
          result = await client
            .from('project_team_members')
            .select(
              `
              id,
              user_id,
              role,
              created_at,
              email
            `,
            )
            .eq('project_id', id);
        } catch (emailColumnError) {
          this.logger.warn('Email column not found, selecting without email column');
          result = await client
            .from('project_team_members')
            .select(
              `
              id,
              user_id,
              role,
              created_at
            `,
            )
            .eq('project_id', id);
        }

        teamMembers = result.data || [];
        error = result.error;
      } catch (tableError) {
        this.logger.warn(`project_team_members table not found: ${tableError.message}`);
        teamMembers = [];
        error = null;
      }

      if (error) {
        this.logger.error(`Error fetching team members: ${error.message}`);
        throw new InternalServerErrorException('Unable to retrieve team members.');
      }

      const userIds = (teamMembers || []).map((m) => m.user_id).filter(Boolean);
      const orgMemberIds = await this.activeOrgMemberIds(
        client,
        project.organization_id,
        userIds,
      );
      const userDetails = await this.directory.findByIds([...orgMemberIds]);

      const formattedMembers = (teamMembers || []).map((member) => {
        const user = userDetails.get(member.user_id);
        const email = user?.email || (member as any).email || undefined;
        const name = user?.fullName || email?.split('@')[0] || 'Team Member';

        return {
          id: member.id,
          userId: member.user_id,
          email: email,
          name: name,
          role: member.role,
          addedAt: member.created_at,
        };
      });

      return {
        members: formattedMembers as any[],
        total: formattedMembers.length,
        message: 'Team members retrieved successfully',
      };
    } catch (error) {
      this.logger.error(`Error getting team members for project ${id}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to access team members for this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to retrieve team members. Please try again or contact support if the problem persists.',
      );
    }
  }

  async addTeamMember(
    id: string,
    dto: AddTeamMemberDto,
    userId: string,
    accessToken?: string,
  ): Promise<TeamMemberResponseDto> {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Please provide a valid project ID.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to add team members.',
      );
    }

    if (!dto.email && !dto.userId) {
      throw new BadRequestException(
        'Either email or user ID must be provided to add a team member.',
      );
    }

    try {
      this.logger.log(`Adding team member to project: ${id} for user: ${userId}`);

      const client = this.database.getUserClient(accessToken);

      const project = await this.projectsRepository.findById(client, id);

      const candidateId =
        dto.userId ?? (dto.email ? await this.directory.findIdByEmail(dto.email) : null);
      const members = candidateId
        ? await this.activeOrgMemberIds(client, project.organization_id, [candidateId])
        : new Set<string>();
      if (!candidateId || !members.has(candidateId)) {
        throw new NotFoundException(NOT_AN_ORG_MEMBER);
      }
      const targetUserId = candidateId;
      const account = (await this.directory.findByIds([targetUserId])).get(targetUserId);

      const { data: existingMember, error: existingError } = await client
        .from('project_team_members')
        .select('id')
        .eq('project_id', id)
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (existingError) {
        throw new Error(
          `Could not check existing team members: ${existingError.message}`,
        );
      }
      if (existingMember) {
        throw new ConflictException('This person is already a member of this project.');
      }

      const { data: newMember, error: insertError } = await client
        .from('project_team_members')
        .insert({
          project_id: id,
          user_id: targetUserId,
          role: dto.role || TeamMemberRole.VIEWER,
          email: account?.email ?? null,
        })
        .select(
          `
          id,
          user_id,
          role,
          created_at,
          email
        `,
        )
        .single();

      if (insertError) {
        if (insertError.code === '23505') {
          throw new ConflictException('This person is already a member of this project.');
        }
        throw new Error(`Could not insert team member: ${insertError.message}`);
      }

      const email = account?.email ?? undefined;
      return {
        teamMember: {
          id: newMember.id,
          userId: newMember.user_id,
          email,
          name: account?.fullName || email?.split('@')[0] || 'Team Member',
          role: newMember.role,
          addedAt: newMember.created_at,
        },
        message: 'Team member added successfully',
      };
    } catch (error) {
      this.logger.error(`Error adding team member to project ${id}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to add team members to this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to add team member. Please try again or contact support if the problem persists.',
      );
    }
  }

  async updateTeamMember(
    id: string,
    memberId: string,
    dto: UpdateTeamMemberDto,
    userId: string,
    accessToken?: string,
  ): Promise<TeamMemberResponseDto> {
    if (!this.isValidUUID(id) || !this.isValidUUID(memberId)) {
      throw new BadRequestException('Please provide valid project and member IDs.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to update team members.',
      );
    }

    try {
      this.logger.log(
        `Updating team member ${memberId} for project: ${id} for user: ${userId}`,
      );

      const client = this.database.getUserClient(accessToken);

      const project = await this.projectsRepository.findById(client, id);

      const { data: updatedMember, error } = await client
        .from('project_team_members')
        .update({ role: dto.role })
        .eq('id', memberId)
        .eq('project_id', id)
        .select(
          `
          id,
          user_id,
          role,
          created_at
        `,
        )
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          throw new NotFoundException(
            "Team member not found or you don't have permission to update them.",
          );
        }
        this.logger.error(`Error updating team member: ${error.message}`);
        throw new InternalServerErrorException('Unable to update team member.');
      }

      let userEmail = '';
      let userName = '';

      try {
        const orgMembers = updatedMember.user_id
          ? await this.activeOrgMemberIds(client, project.organization_id, [
              updatedMember.user_id,
            ])
          : new Set<string>();
        if (orgMembers.has(updatedMember.user_id)) {
          const authUser = (await this.directory.findByIds([updatedMember.user_id])).get(
            updatedMember.user_id,
          );
          if (authUser) {
            userEmail = authUser.email || '';
            userName = authUser.fullName || authUser.email?.split('@')[0] || '';
          }
        }
      } catch (authError) {
        this.logger.warn(`Could not fetch user details: ${authError.message}`);
      }

      return {
        teamMember: {
          id: updatedMember.id,
          userId: updatedMember.user_id,
          email: userEmail,
          name: userName,
          role: updatedMember.role,
          addedAt: updatedMember.created_at,
        },
        message: 'Team member role updated successfully',
      };
    } catch (error) {
      this.logger.error(`Error updating team member ${memberId}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to update team members for this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to update team member. Please try again or contact support if the problem persists.',
      );
    }
  }

  async removeTeamMember(
    id: string,
    memberId: string,
    userId: string,
    accessToken?: string,
  ) {
    if (!this.isValidUUID(id) || !this.isValidUUID(memberId)) {
      throw new BadRequestException('Please provide valid project and member IDs.');
    }

    if (!userId) {
      throw new BadRequestException(
        'User authentication is required to remove team members.',
      );
    }

    try {
      this.logger.log(
        `Removing team member ${memberId} from project: ${id} for user: ${userId}`,
      );

      const client = this.database.getUserClient(accessToken);

      await this.projectsRepository.findById(client, id);

      const { error } = await client
        .from('project_team_members')
        .delete()
        .eq('id', memberId)
        .eq('project_id', id);

      if (error) {
        this.logger.error(`Error removing team member: ${error.message}`);
        throw new InternalServerErrorException('Unable to remove team member.');
      }

      return { message: 'Team member removed from project successfully' };
    } catch (error) {
      this.logger.error(`Error removing team member ${memberId}:`, error.message);

      if (error.message?.includes('row-level security policy')) {
        throw new ForbiddenException(
          'You do not have permission to remove team members from this project.',
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to remove team member. Please try again or contact support if the problem persists.',
      );
    }
  }

  private isValidUUID(uuid: string): boolean {
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    return uuidRegex.test(uuid);
  }
}
