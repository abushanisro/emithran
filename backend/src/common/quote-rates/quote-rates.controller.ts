import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { OrgRole } from '../authz/authz-policy';
import { AccessToken } from '../decorators/access-token.decorator';
import { CurrentOrganization } from '../decorators/current-organization.decorator';
import { OrganizationContextGuard } from '../guards/organization-context.guard';
import { SetQuoteRatesDto } from './dto/set-quote-rates.dto';
import { QuoteRatesService, type FactoryQuoteRates } from './quote-rates.service';

@ApiTags('quote-rates')
@ApiBearerAuth()
@OrgRole('viewer')
@UseGuards(OrganizationContextGuard)
@Controller({ path: 'quote-rates', version: '1' })
export class QuoteRatesController {
  constructor(private readonly quoteRates: QuoteRatesService) {}

  @Get()
  @ApiOperation({
    summary:
      "The caller's organization's effective ex-works quote rates: every factory, or the one named by `location`",
  })
  async list(
    @Query('location') location: string | undefined,
    @AccessToken() accessToken: string | null,
    @CurrentOrganization() organizationId: string,
  ): Promise<FactoryQuoteRates[]> {
    const rates = await this.quoteRates.list(accessToken, organizationId);
    return location ? rates.filter((r) => r.location === location.trim()) : rates;
  }

  @Put(':location')
  @OrgRole('admin')
  @ApiOperation({
    summary:
      "Set the caller's organization's own ex-works quote rates for one factory; the replaced rates are kept as history",
  })
  async set(
    @Param('location') location: string,
    @Body() body: SetQuoteRatesDto,
    @AccessToken() accessToken: string | null,
    @CurrentOrganization() organizationId: string,
  ): Promise<FactoryQuoteRates> {
    const { reason, ...rates } = body;
    await this.quoteRates.set(
      accessToken,
      organizationId,
      location,
      rates,
      reason.trim(),
    );
    return this.effective(accessToken, organizationId, location);
  }

  @Delete(':location')
  @HttpCode(HttpStatus.OK)
  @OrgRole('admin')
  @ApiOperation({
    summary:
      "Return one factory to the default ex-works quote rates for the caller's organization",
  })
  async clear(
    @Param('location') location: string,
    @AccessToken() accessToken: string | null,
    @CurrentOrganization() organizationId: string,
  ): Promise<FactoryQuoteRates> {
    await this.quoteRates.clear(accessToken, organizationId, location);
    return this.effective(accessToken, organizationId, location);
  }

  private async effective(
    accessToken: string | null,
    organizationId: string,
    location: string,
  ): Promise<FactoryQuoteRates> {
    const rates = await this.quoteRates.forFactory(accessToken, organizationId, location);
    if (!rates)
      throw new NotFoundException(
        `There are no quote rates on file for the factory "${location.trim()}".`,
      );
    return rates;
  }
}
