import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequestAuthGuard } from '../../../common/guards/request-auth.guard';
import { AccessToken } from '../../../common/decorators/access-token.decorator';
import { OrgRole } from '../../../common/authz/authz-policy';
import { CurrentOrganization } from '../../../common/decorators/current-organization.decorator';
import { OrganizationContextGuard } from '../../../common/guards/organization-context.guard';
import { ToolingCatalogService } from '../services/tooling-catalog.service';

@ApiTags('Tooling Costs')
@ApiBearerAuth()
@OrgRole('viewer')
@Controller({ path: 'tooling-catalogs', version: '1' })
@UseGuards(RequestAuthGuard)
export class ToolingCatalogController {
  constructor(private readonly catalogs: ToolingCatalogService) {}

  @Get()
  @ApiOperation({ summary: 'The domains that have a tooling catalog' })
  list() {
    return this.catalogs.domains();
  }

  @Get(':domain')
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({
    summary: 'The priced tooling items of one domain, from its staged reference data',
  })
  findOne(
    @Param('domain') domain: string,
    @AccessToken() accessToken: string,
    @CurrentOrganization() organizationId: string,
  ) {
    return this.catalogs.catalog(domain, accessToken, organizationId ?? null);
  }
}
