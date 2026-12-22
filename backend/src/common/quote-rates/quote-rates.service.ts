import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { UserDirectory } from '../database/user-directory';
import { LOCATION_INFO } from '../../modules/bom-items/costing/shared/core/location-info';
import { validQuoteRates, type QuoteRates } from './ex-works-quote';

export interface FactoryQuoteRates {
  location: string;
  rates: QuoteRates;
  source: 'organization' | 'default';
  defaultRates: QuoteRates;
  setBy: string | null;
  reason: string | null;
  updatedAt: string;
}

interface RateRow {
  organization_id: string | null;
  location: string;
  material_overhead_pct: number | string;
  process_overhead_pct: number | string;
  rejection_pct: number | string;
  sga_pct: number | string;
  profit_pct: number | string;
  packing_pct: number | string;
  set_by: string | null;
  reason: string;
  updated_at: string;
}

const COLUMNS =
  'organization_id, location, material_overhead_pct, process_overhead_pct, rejection_pct, sga_pct, profit_pct, packing_pct, set_by, reason, updated_at';

const ratesOf = (row: RateRow): QuoteRates => ({
  materialOverheadPct: Number(row.material_overhead_pct),
  processOverheadPct: Number(row.process_overhead_pct),
  rejectionPct: Number(row.rejection_pct),
  sgaPct: Number(row.sga_pct),
  profitPct: Number(row.profit_pct),
  packingPct: Number(row.packing_pct),
});

const FACTORIES = Object.keys(LOCATION_INFO);
const factoryOrder = (location: string): number => {
  const at = FACTORIES.indexOf(location);
  return at === -1 ? FACTORIES.length : at;
};

@Injectable()
export class QuoteRatesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly directory: UserDirectory,
    private readonly audit: AuditService,
  ) {}

  async list(
    accessToken: string | null,
    organizationId: string | null,
  ): Promise<FactoryQuoteRates[]> {
    const rows = await this.activeRows(accessToken);
    const defaults = rows
      .filter((r) => r.organization_id === null)
      .sort(
        (a, b) =>
          factoryOrder(a.location) - factoryOrder(b.location) ||
          a.location.localeCompare(b.location),
      );
    const own = new Map(
      rows
        .filter((r) => organizationId !== null && r.organization_id === organizationId)
        .map((r) => [r.location, r]),
    );
    const editorIds = [
      ...new Set(
        [...own.values()].map((r) => r.set_by).filter((id): id is string => !!id),
      ),
    ];
    const editors =
      editorIds.length > 0
        ? await this.directory.findByIds(editorIds)
        : new Map<string, { email?: string | null }>();
    return defaults.map((fallback) => {
      const mine = own.get(fallback.location);
      return {
        location: fallback.location,
        rates: ratesOf(mine ?? fallback),
        source: mine ? 'organization' : 'default',
        defaultRates: ratesOf(fallback),
        setBy: mine?.set_by ? (editors.get(mine.set_by)?.email ?? mine.set_by) : null,
        reason: mine ? mine.reason : null,
        updatedAt: (mine ?? fallback).updated_at,
      };
    });
  }

  async forFactory(
    accessToken: string | null,
    organizationId: string | null,
    location: string,
  ): Promise<FactoryQuoteRates | null> {
    const wanted = location.trim();
    if (wanted === '') return null;
    return (
      (await this.list(accessToken, organizationId)).find((r) => r.location === wanted) ??
      null
    );
  }

  async set(
    accessToken: string | null,
    organizationId: string,
    location: string,
    rates: QuoteRates,
    reason: string,
  ): Promise<void> {
    if (!validQuoteRates(rates))
      throw new UnprocessableEntityException(
        'Each quote rate is a percentage from 0 to 100.',
      );
    const factory = location.trim();
    const previous = await this.forFactory(accessToken, organizationId, factory);
    if (!previous)
      throw new UnprocessableEntityException(
        `There are no quote rates on file for the factory "${factory}".`,
      );
    await this.audit.audited(
      {
        action: 'quote_rates.changed',
        organizationId,
        targetType: 'factory_quote_rates',
        targetId: factory,
        meta: {
          location: factory,
          rates: JSON.stringify(rates),
          previousRates: JSON.stringify(previous.rates),
          previousSource: previous.source,
          reason,
        },
      },
      async () => {
        const { error } = await this.database
          .getUserClient(accessToken)
          .rpc('set_factory_quote_rates', {
            p_organization_id: organizationId,
            p_location: factory,
            p_material_overhead_pct: rates.materialOverheadPct,
            p_process_overhead_pct: rates.processOverheadPct,
            p_rejection_pct: rates.rejectionPct,
            p_sga_pct: rates.sgaPct,
            p_profit_pct: rates.profitPct,
            p_packing_pct: rates.packingPct,
            p_reason: reason,
          });
        if (error) {
          if (error.code === '42501')
            throw new ForbiddenException(
              'Only an admin of this organization can change its quote rates.',
            );
          throw new UnprocessableEntityException(
            `Could not update the quote rates of ${factory}: ${error.message}`,
          );
        }
      },
    );
  }

  async clear(
    accessToken: string | null,
    organizationId: string,
    location: string,
  ): Promise<void> {
    const factory = location.trim();
    const previous = await this.forFactory(accessToken, organizationId, factory);
    if (previous?.source !== 'organization') return;
    await this.audit.audited(
      {
        action: 'quote_rates.cleared',
        organizationId,
        targetType: 'factory_quote_rates',
        targetId: factory,
        meta: { location: factory, previousRates: JSON.stringify(previous.rates) },
      },
      async () => {
        const { error } = await this.database
          .getUserClient(accessToken)
          .rpc('clear_factory_quote_rates', {
            p_organization_id: organizationId,
            p_location: factory,
          });
        if (error) {
          if (error.code === '42501')
            throw new ForbiddenException(
              'Only an admin of this organization can change its quote rates.',
            );
          throw new UnprocessableEntityException(
            `Could not return ${factory} to the default quote rates: ${error.message}`,
          );
        }
      },
    );
  }

  private async activeRows(accessToken: string | null): Promise<RateRow[]> {
    const { data, error } = await this.database
      .getUserClient(accessToken)
      .from('factory_quote_rates')
      .select(COLUMNS)
      .eq('is_active', true);
    if (error)
      throw new ServiceUnavailableException(
        `Quote rates unavailable: failed to read factory_quote_rates: ${error.message}`,
      );
    return (data ?? []) as unknown as RateRow[];
  }
}
