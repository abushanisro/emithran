import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

import { OrgRole } from '../authz/authz-policy';
import { AccessToken } from '../decorators/access-token.decorator';
import { DatabaseService } from '../database/database.service';

export class QueryAuditEventsDto {
  @IsOptional() @Matches(/^[a-z_]+\.[a-z_]+$/) action?: string;
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsUUID() organizationId?: string;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
}

const DEFAULT_LIMIT = 50;

@ApiTags('Audit')
@ApiBearerAuth()
@OrgRole('admin')
@Controller({ path: 'audit-events', version: '1' })
export class AuditController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @ApiOperation({
    summary: 'Audit events of the organizations you administer, newest first',
  })
  async list(@Query() filters: QueryAuditEventsDto, @AccessToken() token: string) {
    const limit = filters.limit ?? DEFAULT_LIMIT;
    let query = this.database
      .getUserClient(token)
      .from('audit_events')
      .select(
        'id, at, org_id, actor_id, actor_kind, action, target_type, target_id, outcome, ip, request_id, meta',
      )
      .order('id', { ascending: false })
      .limit(limit + 1);
    if (filters.action) query = query.eq('action', filters.action);
    if (filters.actorId) query = query.eq('actor_id', filters.actorId);
    if (filters.organizationId) query = query.eq('org_id', filters.organizationId);
    if (filters.from) query = query.gte('at', filters.from);
    if (filters.to) query = query.lte('at', filters.to);
    if (filters.before) query = query.lt('id', filters.before);

    const { data, error } = await query;
    if (error) throw new Error(`Could not read audit events: ${error.message}`);
    const rows = (data ?? []) as { id: number }[];
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: rows.length > limit ? (items[items.length - 1]?.id ?? null) : null,
    };
  }
}
