interface User {
  id: string;
  email: string;
  [key: string]: any;
}
import { BelongsToModule } from '../../common/modules/optional-module';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { VaveService } from './vave.service';
import {
  CreateVaveProjectDto,
  UpdateVaveProjectDto,
  BulkImportVaveBomDto,
  UpdateVaveIdeaDto,
  BulkCreateVaveIdeasDto,
  CreateVaveShouldCostDto,
} from './dto/vave.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { OrgRole } from '../../common/authz/authz-policy';

@ApiTags('VAVE')
@ApiBearerAuth()
@OrgRole('member')
@BelongsToModule('vave')
@Controller({ path: 'vave-projects', version: '1' })
export class VaveController {
  constructor(private readonly vaveService: VaveService) {}

  @OrgRole('viewer')
  @Get()
  @ApiOperation({ summary: 'List all VAVE projects for the current user' })
  @ApiResponse({ status: 200 })
  async listProjects(@CurrentUser() user: User, @AccessToken() token: string) {
    return this.vaveService.findAllProjects(user.id, token);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new VAVE project' })
  @ApiResponse({ status: 201 })
  async createProject(
    @Body() dto: CreateVaveProjectDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.vaveService.createProject(dto, user.id, token);
  }

  @OrgRole('viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get VAVE project detail with stats' })
  async getProject(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.vaveService.findOneProject(id, user.id, token);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update VAVE project' })
  async updateProject(
    @Param('id') id: string,
    @Body() dto: UpdateVaveProjectDto,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.vaveService.updateProject(id, dto, user.id, token);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete VAVE project' })
  async deleteProject(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @AccessToken() token: string,
  ) {
    return this.vaveService.deleteProject(id, user.id, token);
  }

  @OrgRole('viewer')
  @Get(':id/bom')
  @ApiOperation({ summary: 'List BOM items for a VAVE project' })
  async listBomItems(@Param('id') projectId: string, @AccessToken() token: string) {
    return this.vaveService.findBomItems(projectId, token);
  }

  @Post(':id/bom/batches')
  @ApiOperation({ summary: 'Bulk import BOM items into a VAVE project' })
  async bulkImportBom(
    @Param('id') projectId: string,
    @Body() dto: BulkImportVaveBomDto,
    @AccessToken() token: string,
  ) {
    return this.vaveService.bulkImportBom(projectId, dto, token);
  }

  @Delete(':id/bom/:itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a BOM item' })
  async deleteBomItem(
    @Param('id') projectId: string,
    @Param('itemId') itemId: string,
    @AccessToken() token: string,
  ) {
    return this.vaveService.deleteBomItem(projectId, itemId, token);
  }

  @OrgRole('viewer')
  @Get(':id/ideas')
  @ApiOperation({ summary: 'List VAVE ideas for a project' })
  async listIdeas(@Param('id') projectId: string, @AccessToken() token: string) {
    return this.vaveService.findIdeas(projectId, token);
  }

  @Post(':id/ideas/batches')
  @ApiOperation({ summary: 'Bulk create VAVE ideas (e.g., from AI ideation)' })
  async bulkCreateIdeas(
    @Param('id') projectId: string,
    @Body() dto: BulkCreateVaveIdeasDto,
    @AccessToken() token: string,
  ) {
    return this.vaveService.bulkCreateIdeas(projectId, dto, token);
  }

  @Put(':id/ideas/:ideaId')
  @ApiOperation({ summary: 'Update a VAVE idea (status, quadrant, etc.)' })
  async updateIdea(
    @Param('id') projectId: string,
    @Param('ideaId') ideaId: string,
    @Body() dto: UpdateVaveIdeaDto,
    @AccessToken() token: string,
  ) {
    return this.vaveService.updateIdea(projectId, ideaId, dto, token);
  }

  @Delete(':id/ideas/:ideaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a VAVE idea' })
  async deleteIdea(
    @Param('id') projectId: string,
    @Param('ideaId') ideaId: string,
    @AccessToken() token: string,
  ) {
    return this.vaveService.deleteIdea(projectId, ideaId, token);
  }

  @OrgRole('viewer')
  @Get(':id/should-costs')
  @ApiOperation({ summary: 'List should-cost records for a VAVE project' })
  async listShouldCosts(@Param('id') projectId: string, @AccessToken() token: string) {
    return this.vaveService.findShouldCosts(projectId, token);
  }

  @Post(':id/should-costs')
  @ApiOperation({ summary: 'Upsert a should-cost record for a part' })
  async upsertShouldCost(
    @Param('id') projectId: string,
    @Body() dto: CreateVaveShouldCostDto,
    @AccessToken() token: string,
  ) {
    return this.vaveService.upsertShouldCost(projectId, dto, token);
  }
}
