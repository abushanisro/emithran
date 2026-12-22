import { createHash } from 'crypto';
import {
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { UserDirectory } from '../database/user-directory';
import { DatabaseService } from '../database/database.service';
import { currentRequestAuth } from '../request-context/request-auth-context';

export interface ExchangeRateRow {
  currency: string;
  name: string | null;
  rate: number;
  source: 'organization' | 'default';
  defaultRate: number;
  effectiveDate: string;
  editedBy: string | null;
  editReason: string | null;
  sourceActive: boolean | null;
  sourceModifiedBy: string | null;
  sourceModifiedAt: string | null;
  updatedAt: string;
}

export const ANCHOR_CURRENCY = 'USD';

export interface RateSnapshot {
  convertOptional(fromCurrency: string, toCurrency: string): number | null;
  convertStrict(fromCurrency: string, toCurrency: string): number;
  toUsd(amount: number, fromCurrency: string): number;
  has(currency: string): boolean;
  rates(): Record<string, number>;
  organizationId: string | null;
}

function makeSnapshot(
  rates: ReadonlyMap<string, number>,
  organizationId: string | null,
): RateSnapshot {
  const convertOptional = (fromCurrency: string, toCurrency: string): number | null => {
    const from = fromCurrency.toUpperCase();
    const to = toCurrency.toUpperCase();
    if (from === to) return 1;
    const fromRate = rates.get(from);
    const toRate = rates.get(to);
    if (fromRate == null || toRate == null) return null;
    return fromRate / toRate;
  };
  const convertStrict = (fromCurrency: string, toCurrency: string): number => {
    const rate = convertOptional(fromCurrency, toCurrency);
    if (rate == null) {
      throw new UnprocessableEntityException(
        `No exchange rate on file for '${fromCurrency}' → '${toCurrency}' — add one via the exchange_rates table/admin settings.`,
      );
    }
    return rate;
  };
  return {
    convertOptional,
    convertStrict,
    toUsd: (amount: number, fromCurrency: string) =>
      amount * convertStrict(fromCurrency, 'USD'),
    has: (currency: string) => rates.has(currency.toUpperCase()),
    rates: () => Object.fromEntries(rates),
    organizationId,
  };
}

export function organizationIdOf(row: unknown): string | null {
  const value = (row as { organization_id?: unknown } | null | undefined)
    ?.organization_id;
  return typeof value === 'string' && value !== '' ? value : null;
}

function toUsdPerUnit(
  rows: ReadonlyArray<{ currency: string; rate: number }>,
): Map<string, number> {
  const map = new Map([[ANCHOR_CURRENCY, 1]]);
  for (const row of rows) {
    if (row.currency && row.rate > 0) map.set(row.currency, 1 / row.rate);
  }
  return map;
}

interface CacheEntry<T> {
  value: T;
  loadedAt: number;
}

export const FX_RATE_CHANGE_NEEDS_CONFIRMATION = 'FX_RATE_CHANGE_NEEDS_CONFIRMATION';

export function rateChangePercent(current: number, next: number): number {
  return (Math.abs(next - current) / current) * 100;
}

@Injectable()
export class ExchangeRateService {
  private readonly logger = new Logger(ExchangeRateService.name);

  private globalDefaults: CacheEntry<Map<string, number>> | null = null;
  private readonly organizationRates = new Map<string, CacheEntry<Map<string, number>>>();
  private static readonly CACHE_TTL_MS = 5 * 60 * 1000;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly directory: UserDirectory,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async getSnapshot(
    accessToken: string | null,
    organizationId: string | null,
  ): Promise<RateSnapshot> {
    const defaults = await this.loadGlobalDefaults(accessToken);
    if (!organizationId) return makeSnapshot(new Map(defaults), null);
    const own = await this.loadOrganizationRates(accessToken, organizationId);
    return makeSnapshot(new Map([...defaults, ...own]), organizationId);
  }

  async listCurrencies(
    accessToken: string | null,
  ): Promise<Array<{ code: string; name: string }>> {
    const defaults = await this.loadGlobalDefaults(accessToken);
    const { data, error } = await this.databaseService
      .getUserClient(accessToken ?? undefined)
      .from('exchange_rates')
      .select('to_currency, currency_name')
      .eq('is_active', true)
      .eq('from_currency', ANCHOR_CURRENCY);
    if (error) {
      throw new ServiceUnavailableException(
        `Currency names unavailable — failed to read exchange_rates: ${error.message}`,
      );
    }
    const names = new Map(
      (data ?? []).map((r) => [
        r.to_currency as string,
        r.currency_name as string | null,
      ]),
    );
    const isoNames = new Intl.DisplayNames(['en'], { type: 'currency' });
    return [...defaults.keys()]
      .sort()
      .map((code) => ({ code, name: names.get(code) ?? isoNames.of(code) ?? code }));
  }

  async listRates(
    accessToken: string | null,
    organizationId: string,
  ): Promise<ExchangeRateRow[]> {
    const client = this.databaseService.getUserClient(accessToken ?? undefined);
    const { data, error } = await client
      .from('exchange_rates')
      .select(
        'to_currency, currency_name, rate, effective_date, source_active, source_modified_by, source_modified_at, updated_at',
      )
      .eq('is_active', true)
      .eq('from_currency', ANCHOR_CURRENCY)
      .order('to_currency');
    if (error) {
      throw new ServiceUnavailableException(
        `Exchange rates unavailable — failed to read exchange_rates: ${error.message}`,
      );
    }
    const own = await this.readOrganizationRows(accessToken, organizationId);
    const ownByCurrency = new Map(own.map((r) => [r.currency, r]));
    const editorIds = [
      ...new Set(own.map((r) => r.set_by).filter((id): id is string => !!id)),
    ];
    const editors = await this.directory.findByIds(editorIds);
    return (data ?? []).map((r) => {
      const mine = ownByCurrency.get(r.to_currency);
      return {
        currency: r.to_currency,
        name: r.currency_name,
        rate: Number(mine ? mine.rate : r.rate),
        source: mine ? 'organization' : 'default',
        defaultRate: Number(r.rate),
        effectiveDate: mine ? mine.effective_date : r.effective_date,
        editedBy: mine
          ? mine.set_by
            ? (editors.get(mine.set_by)?.email ?? mine.set_by)
            : null
          : null,
        editReason: mine ? mine.reason : null,
        sourceActive: r.source_active,
        sourceModifiedBy: r.source_modified_by,
        sourceModifiedAt: r.source_modified_at,
        updatedAt: mine ? mine.updated_at : r.updated_at,
      };
    });
  }

  async setRate(
    accessToken: string | null,
    organizationId: string,
    currency: string,
    rate: number,
    reason: string,
    confirmed = false,
  ): Promise<void> {
    const code = currency.trim().toUpperCase();
    const previousRate = await this.storedRate(accessToken, organizationId, code);
    const maxChangePercent = this.config.getOrThrow<number>('FX_RATE_MAX_CHANGE_PERCENT');
    const changePercent =
      previousRate === null ? null : rateChangePercent(previousRate, rate);
    if (changePercent !== null && changePercent > maxChangePercent && !confirmed) {
      throw new UnprocessableEntityException({
        code: FX_RATE_CHANGE_NEEDS_CONFIRMATION,
        message: `The new ${code} rate is ${changePercent.toFixed(1)}% away from the current one (limit ${maxChangePercent}%). Confirm the change to apply it.`,
        details: {
          currency: code,
          currentRate: previousRate,
          rate,
          changePercent,
          maxChangePercent,
        },
      });
    }

    await this.audit.audited(
      {
        action: 'fx_rate.changed',
        organizationId,
        targetType: 'exchange_rate',
        targetId: code,
        meta: {
          currency: code,
          rate,
          reason,
          confirmed,
          ...(previousRate !== null ? { previousRate } : {}),
        },
      },
      async () => {
        const { error } = await this.databaseService
          .getUserClient(accessToken ?? undefined)
          .rpc('set_organization_exchange_rate', {
            p_organization_id: organizationId,
            p_currency: code,
            p_rate: rate,
            p_reason: reason,
          });
        if (error) {
          if (error.code === '42501')
            throw new ForbiddenException(
              'Only an admin of this organization can change its exchange rates.',
            );
          throw new UnprocessableEntityException(
            `Could not update the ${code} exchange rate: ${error.message}`,
          );
        }
      },
    );
    for (const key of [...this.organizationRates.keys()]) {
      if (key.startsWith(`${organizationId}:`)) this.organizationRates.delete(key);
    }
  }

  private async storedRate(
    accessToken: string | null,
    organizationId: string,
    code: string,
  ): Promise<number | null> {
    const own = (await this.readOrganizationRows(accessToken, organizationId)).find(
      (r) => r.currency === code,
    );
    if (own) return Number(own.rate);
    const { data, error } = await this.databaseService
      .getUserClient(accessToken ?? undefined)
      .from('exchange_rates')
      .select('to_currency, rate')
      .eq('is_active', true)
      .eq('from_currency', ANCHOR_CURRENCY)
      .eq('to_currency', code);
    if (error) {
      throw new ServiceUnavailableException(
        `Exchange rates unavailable — failed to read exchange_rates: ${error.message}`,
      );
    }
    const row = (data ?? []).find((r) => r.to_currency === code);
    return row ? Number(row.rate) : null;
  }

  private async loadGlobalDefaults(
    accessToken: string | null,
  ): Promise<Map<string, number>> {
    const now = Date.now();
    if (
      this.globalDefaults &&
      now - this.globalDefaults.loadedAt < ExchangeRateService.CACHE_TTL_MS
    ) {
      return this.globalDefaults.value;
    }
    const { data, error } = await this.databaseService
      .getUserClient(accessToken ?? undefined)
      .from('exchange_rates')
      .select('to_currency, rate')
      .eq('is_active', true)
      .eq('from_currency', ANCHOR_CURRENCY);
    if (error) {
      throw new ServiceUnavailableException(
        `Exchange rates unavailable — failed to read exchange_rates: ${error.message}`,
      );
    }
    const value = toUsdPerUnit(
      (data ?? []).map((r) => ({
        currency: r.to_currency as string,
        rate: Number(r.rate),
      })),
    );
    if (value.size === 1) {
      throw new ServiceUnavailableException(
        'Exchange rates unavailable — exchange_rates table has no active rates.',
      );
    }
    this.globalDefaults = { value, loadedAt: now };
    this.logger.log(
      `Global default exchange rates loaded: ${JSON.stringify(Object.fromEntries(value))}`,
    );
    return value;
  }

  private async loadOrganizationRates(
    accessToken: string | null,
    organizationId: string,
  ): Promise<Map<string, number>> {
    const now = Date.now();
    const key = `${organizationId}:${this.callerKey(accessToken)}`;
    const cached = this.organizationRates.get(key);
    if (cached && now - cached.loadedAt < ExchangeRateService.CACHE_TTL_MS)
      return cached.value;

    const rows = await this.readOrganizationRows(accessToken, organizationId);
    const value = toUsdPerUnit(
      rows.map((r) => ({ currency: r.currency, rate: Number(r.rate) })),
    );
    value.delete(ANCHOR_CURRENCY);
    for (const [k, entry] of this.organizationRates) {
      if (now - entry.loadedAt >= ExchangeRateService.CACHE_TTL_MS)
        this.organizationRates.delete(k);
    }
    this.organizationRates.set(key, { value, loadedAt: now });
    return value;
  }

  private async readOrganizationRows(accessToken: string | null, organizationId: string) {
    const { data, error } = await this.databaseService
      .getUserClient(accessToken ?? undefined)
      .rpc('get_organization_exchange_rates', { p_organization_id: organizationId });
    if (error) {
      if (error.code === '42501')
        throw new ForbiddenException('You are not a member of this organization.');
      throw new ServiceUnavailableException(
        `Exchange rates unavailable — failed to read the organization's rates: ${error.message}`,
      );
    }
    return (data ?? []) as Array<{
      currency: string;
      rate: number | string;
      set_by: string | null;
      reason: string;
      effective_date: string;
      updated_at: string;
    }>;
  }

  private callerKey(accessToken: string | null): string {
    const token = accessToken ?? currentRequestAuth()?.accessToken ?? '';
    return createHash('sha256').update(token).digest('hex').slice(0, 32);
  }
}
