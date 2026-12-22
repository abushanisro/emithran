import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

import { RecentKeys } from '../cache/recent-keys';
import { currentRequestAuth } from '../request-context/request-auth-context';
import { DatabaseService } from '../database/database.service';
import { buildAuditRow, type AuditEventInput } from './audit-row';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  private readonly recentDenials = new RecentKeys(60_000, 500);
  private readonly denialsInFlight = new Set<string>();

  constructor(private readonly database: DatabaseService) {}

  async record(event: AuditEventInput): Promise<void> {
    const row = buildAuditRow(event, currentRequestAuth());
    const { error } = await this.database
      .getPrivilegedClient('audit: write an audit event through record_audit_event')
      .rpc('record_audit_event', row);
    if (error) {
      this.logger.error(
        `audit write failed for ${row.p_action} on ${row.p_target_type ?? '-'}/${row.p_target_id ?? '-'}: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'The action could not be recorded in the audit trail.',
      );
    }
  }

  async recordBestEffort(event: AuditEventInput): Promise<void> {
    try {
      await this.record(event);
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException))
        this.logger.warn(
          `audit event ${event.action} not recorded: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
  }

  async recordDenied(
    reason: string,
    actorKey: string,
    event: Omit<AuditEventInput, 'action' | 'outcome'>,
  ): Promise<void> {
    const key = `${actorKey}:${reason}:${event.organizationId ?? '-'}`;
    if (this.recentDenials.has(key) || this.denialsInFlight.has(key)) return;
    this.denialsInFlight.add(key);
    try {
      await this.record({
        ...event,
        action: 'auth.forbidden',
        outcome: 'denied',
        meta: { ...event.meta, reason },
      });
      this.recentDenials.mark(key);
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException))
        this.logger.warn(
          `audit denial ${reason} not recorded: ${error instanceof Error ? error.message : String(error)}`,
        );
    } finally {
      this.denialsInFlight.delete(key);
    }
  }

  async audited<T>(event: AuditEventInput, run: () => Promise<T>): Promise<T> {
    let result: T;
    try {
      result = await run();
    } catch (error) {
      await this.recordBestEffort({ ...event, outcome: 'error' });
      throw error;
    }
    await this.record({ ...event, outcome: 'ok' });
    return result;
  }

  async purged(
    dataset: string,
    run: () => Promise<{ deleted: number }>,
  ): Promise<{ deleted: number }> {
    const organizations = await this.administeredOrganizations();
    let result: { deleted: number };
    try {
      result = await run();
    } catch (error) {
      await this.recordPurge(
        organizations,
        {
          action: 'reference_data.purged',
          targetType: dataset,
          outcome: 'error',
          meta: { dataset },
        },
        false,
      );
      throw error;
    }
    await this.recordPurge(
      organizations,
      {
        action: 'reference_data.purged',
        targetType: dataset,
        outcome: 'ok',
        meta: { dataset, deleted: result.deleted },
      },
      true,
    );
    return result;
  }

  private async recordPurge(
    organizations: string[],
    event: AuditEventInput,
    awaited: boolean,
  ): Promise<void> {
    const write = awaited
      ? (e: AuditEventInput) => this.record(e)
      : (e: AuditEventInput) => this.recordBestEffort(e);
    if (
      event.organizationId ||
      currentRequestAuth()?.organizationId ||
      organizations.length === 0
    )
      return write(event);
    for (const organizationId of organizations) await write({ ...event, organizationId });
  }

  private async administeredOrganizations(): Promise<string[]> {
    const auth = currentRequestAuth();
    if (!auth?.userId || !auth.accessToken || auth.organizationId) return [];
    const userId = auth.userId;
    const { data, error } = await this.database
      .getUserClient(auth.accessToken)
      .from('organization_members')
      .select('organization_id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .in('role', ['admin', 'owner']);
    if (error) return [];
    return [
      ...new Set(
        ((data ?? []) as Array<{ organization_id: string | null }>).flatMap((m) =>
          m.organization_id ? [m.organization_id] : [],
        ),
      ),
    ];
  }

  async auditedRowChange<T>(
    table: 'bom_items' | 'boms',
    id: string,
    action: 'bom.deleted' | 'bom_item.deleted' | 'cost.applied',
    run: () => Promise<T>,
    meta?: Record<string, unknown>,
  ): Promise<T> {
    const facts = await this.describe(table, id);
    return this.audited(
      {
        action,
        targetType: table === 'boms' ? 'bom' : 'bom_item',
        targetId: id,
        ...(facts.organizationId ? { organizationId: facts.organizationId } : {}),
        meta: { ...(facts.name ? { name: facts.name } : {}), ...meta },
      },
      run,
    );
  }

  async describe(
    table: 'bom_items' | 'boms',
    id: string,
  ): Promise<{ organizationId?: string; name?: string }> {
    const { data, error } = await this.database
      .getPrivilegedClient(
        'audit: find the organization and name of the row being changed',
      )
      .from(table)
      .select('organization_id, name')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return {};
    const row = data as { organization_id?: string | null; name?: string | null };
    return {
      ...(row.organization_id ? { organizationId: row.organization_id } : {}),
      ...(row.name ? { name: row.name } : {}),
    };
  }
}
