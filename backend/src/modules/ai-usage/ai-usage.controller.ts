import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { AiUsageService } from './ai-usage.service';
import { AiUsageChatDto } from './dto/ai-usage-chat.dto';
import { AiAccountService } from '../../common/ai/ai-account.service';
import { Authenticated, OrgRole } from '../../common/authz/authz-policy';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { CurrentOrganization } from '../../common/decorators/current-organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationContextGuard } from '../../common/guards/organization-context.guard';

import type { AiCall, ProjectAiSpend } from './ai-spend';
import type { AiUsageSummary } from './ai-usage';
import type { AiAccount } from '../../common/ai/ai-account';

@ApiTags('AI usage')
@ApiBearerAuth()
@OrgRole('viewer')
@Controller({ path: 'ai-usage-totals', version: '1' })
export class AiUsageController {
  constructor(private readonly usage: AiUsageService) {}

  @Get()
  @UseGuards(OrganizationContextGuard)
  @ApiOperation({
    summary:
      "The organization's AI tokens today against the daily allowances, by feature, and for each of the last 30 days.",
  })
  async summary(
    @CurrentUser() user: { id: string },
    @CurrentOrganization() organizationId: string,
    @AccessToken() token: string,
  ): Promise<AiUsageSummary> {
    return this.usage.summary({ userId: user.id, organizationId, accessToken: token });
  }
}

@ApiTags('AI usage')
@ApiBearerAuth()
@OrgRole('viewer')
@UseGuards(OrganizationContextGuard)
@Controller({ path: 'ai-usage-projects', version: '1' })
export class AiUsageProjectsController {
  constructor(private readonly usage: AiUsageService) {}

  @Get(':projectId')
  @ApiOperation({
    summary:
      "A project's AI calls, tokens and dollars: in all, and for each BOM AI was spent on.",
  })
  @ApiResponse({ status: 404, description: 'project_not_found' })
  project(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: { id: string },
    @CurrentOrganization() organizationId: string,
    @AccessToken() token: string,
  ): Promise<ProjectAiSpend> {
    return this.usage.project(projectId, {
      userId: user.id,
      organizationId,
      accessToken: token,
    });
  }
}

const CALLS_SHOWN = 20;
const MAX_CALLS = 50;

@ApiTags('AI usage')
@ApiBearerAuth()
@OrgRole('viewer')
@UseGuards(OrganizationContextGuard)
@Controller({ path: 'ai-usage-calls', version: '1' })
export class AiUsageCallsController {
  constructor(private readonly usage: AiUsageService) {}

  @Get()
  @ApiOperation({
    summary:
      "The caller's own latest AI calls in this organization, the newest first: tokens of each kind and dollars, per call.",
  })
  calls(
    @CurrentUser() user: { id: string },
    @CurrentOrganization() organizationId: string,
    @AccessToken() token: string,
    @Query('limit') limit?: string,
  ): Promise<AiCall[]> {
    const asked = Number.parseInt(limit ?? '', 10);
    return this.usage.calls(
      { userId: user.id, organizationId, accessToken: token },
      Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_CALLS) : CALLS_SHOWN,
    );
  }
}

@ApiTags('AI usage')
@ApiBearerAuth()
@OrgRole('member')
@UseGuards(OrganizationContextGuard)
@Controller({ path: 'ai-usage-chats', version: '1' })
export class AiUsageChatsController {
  constructor(private readonly usage: AiUsageService) {}

  @Put(':chatId')
  @ApiOperation({
    summary:
      "The chat has made this BOM: the caller's AI calls of the chat that belong to nothing yet belong to it and to its project.",
  })
  @ApiResponse({ status: 404, description: 'bom_not_found' })
  link(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Body() dto: AiUsageChatDto,
    @CurrentUser() user: { id: string },
    @CurrentOrganization() organizationId: string,
    @AccessToken() token: string,
  ): Promise<{ linkedCalls: number }> {
    return this.usage.linkChat(chatId, dto.bomId, {
      userId: user.id,
      organizationId,
      accessToken: token,
    });
  }
}

@ApiTags('AI usage')
@ApiBearerAuth()
@Controller({ path: 'ai-account-totals', version: '1' })
export class AiAccountController {
  constructor(private readonly account: AiAccountService) {}

  @Authenticated()
  @Get()
  @ApiOperation({
    summary:
      "The Anthropic account's spend this month against its limit, and the last seven days' tokens by model, from Anthropic's own reports.",
  })
  totals(): Promise<AiAccount> {
    return this.account.read();
  }
}
