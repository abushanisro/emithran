import Anthropic from '@anthropic-ai/sdk';
import {
  BadGatewayException,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  accountRanges,
  accountTotals,
  monthlyLimitUsd,
  usdFromCents,
  type AiAccount,
  type AiAccountTotals,
} from './ai-account';
import { monthBudgetUsd } from './ai-month-budget';

const KEEP_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const RETRY_MS = 60_000;

async function all<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const read: T[] = [];
  for await (const row of rows) read.push(row);
  return read;
}

@Injectable()
export class AiAccountService implements OnModuleInit {
  private readonly logger = new Logger(AiAccountService.name);
  private readonly client: Anthropic | null;
  private readonly settingLimitUsd: number | null;
  private readonly settingBudgetUsd: number | null;
  private limitsReported = true;
  private kept: { until: number; totals: AiAccountTotals } | null = null;
  private reading: Promise<AiAccountTotals> | null = null;
  private retryAt = 0;

  constructor(config: ConfigService) {
    const key = config.get<string>('ANTHROPIC_ADMIN_API_KEY');
    this.client = key
      ? new Anthropic({ apiKey: key, timeout: 30_000, maxRetries: 1 })
      : null;
    const limit = Number(
      config.get<string | number>('ANTHROPIC_MONTHLY_SPEND_LIMIT_USD'),
    );
    this.settingLimitUsd = Number.isFinite(limit) && limit > 0 ? limit : null;
    const budget = config.get<string | number>('AI_MONTHLY_BUDGET_USD');
    this.settingBudgetUsd =
      Number.isFinite(Number(budget)) && Number(budget) > 0 ? Number(budget) : null;
  }

  onModuleInit(): void {
    this.latest();
  }

  async read(now: Date = new Date()): Promise<AiAccount> {
    const client = this.client;
    if (!client) return { configured: false };
    if (this.kept && this.kept.until > now.getTime())
      return { configured: true, ...this.kept.totals };
    this.reading ??= this.report(client, now).finally(() => {
      this.reading = null;
    });
    const totals = await this.reading;
    this.kept = { until: now.getTime() + KEEP_MS, totals };
    return { configured: true, ...totals };
  }

  latest(now: Date = new Date()): AiAccountTotals | null {
    if (!this.client) return null;
    if (
      (!this.kept || this.kept.until <= now.getTime()) &&
      !this.reading &&
      now.getTime() >= this.retryAt
    ) {
      void this.read(now).catch(() => {
        this.retryAt = now.getTime() + RETRY_MS;
      });
    }
    return this.kept?.totals ?? null;
  }

  monthBudgetUsd(): number | null {
    return this.kept
      ? this.kept.totals.month.budgetUsd
      : monthBudgetUsd(this.settingBudgetUsd, this.settingLimitUsd);
  }

  private async report(client: Anthropic, now: Date): Promise<AiAccountTotals> {
    const { analytics } = client.beta.organization;
    const ranges = accountRanges(now);
    try {
      const [month, weekUsage, weekCost, limitUsd] = await Promise.all([
        now.getTime() - Date.parse(ranges.monthStart) < HOUR_MS
          ? null
          : analytics.cost.list({ starting_at: ranges.monthStart }),
        all(
          analytics.usage.list({
            starting_at: ranges.weekStart,
            group_by: ['model'],
            limit: 1000,
          }),
        ),
        all(
          analytics.cost.list({
            starting_at: ranges.weekStart,
            group_by: ['model'],
            limit: 1000,
          }),
        ),
        this.limitUsd(client),
      ]);
      const budgetUsd = monthBudgetUsd(this.settingBudgetUsd, limitUsd);
      return accountTotals({
        now,
        monthSpendUsd: usdFromCents(month?.data[0]?.cost.amount),
        asOf: month?.data_refreshed_at ?? null,
        limitUsd,
        budgetUsd,
        weekUsage,
        weekCost,
      });
    } catch (error) {
      const status =
        error instanceof Anthropic.APIError && typeof error.status === 'number'
          ? ` (HTTP ${error.status})`
          : '';
      this.logger.warn(
        `Anthropic account reports not read${status}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException({
        code: 'AI_ACCOUNT_UNAVAILABLE',
        message: `Anthropic did not give the account's usage and cost reports${status}. Check the Admin API key.`,
      });
    }
  }

  private async limitUsd(client: Anthropic): Promise<number | null> {
    if (this.limitsReported) {
      try {
        const reported = monthlyLimitUsd(
          await all(
            client.beta.organization.spendLimits.list({ scope_type: ['organization'] }),
          ),
        );
        if (reported !== null) return reported;
      } catch (error) {
        this.limitsReported = false;
        this.logger.log(
          `Anthropic reports no spend limits for this account (${error instanceof Error ? error.message : String(error)}): using ANTHROPIC_MONTHLY_SPEND_LIMIT_USD`,
        );
      }
    }
    return this.settingLimitUsd;
  }
}
