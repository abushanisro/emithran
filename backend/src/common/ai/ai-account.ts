export interface CostRow {
  cost: { amount: string };
  group: { model: string | null };
}
export interface UsageRow {
  usage: {
    total_tokens: number;
    uncached_input_tokens: number;
    cache_read_input_tokens: number;
    output_tokens: number;
    requests: number | null;
    cache_creation: {
      ephemeral_1h_input_tokens: number;
      ephemeral_5m_input_tokens: number;
    };
  };
  group: { model: string | null };
}
export interface LimitRow {
  amount: string | null;
  currency: string;
  is_enabled: boolean;
  period: string;
  scope: { type: string };
}

export interface AiAccountModel {
  model: string;
  tokens: number;
  requests: number;
  spendUsd: number;
}
export interface AiAccountTotals {
  asOf: string | null;
  month: {
    startsAt: string;
    resetsAt: string;
    spendUsd: number;
    limitUsd: number | null;
    budgetUsd: number | null;
  };
  week: {
    startsAt: string;
    tokens: number;
    uncachedInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    requests: number;
    spendUsd: number;
    models: AiAccountModel[];
  };
}
export type AiAccount = { configured: false } | ({ configured: true } & AiAccountTotals);

const HOUR_MS = 3_600_000;
export const NO_MODEL = 'Other';

export function accountRanges(now: Date): {
  monthStart: string;
  resetsAt: string;
  weekStart: string;
} {
  const year = now.getUTCFullYear(),
    month = now.getUTCMonth();
  return {
    monthStart: new Date(Date.UTC(year, month, 1)).toISOString(),
    resetsAt: new Date(Date.UTC(year, month + 1, 1)).toISOString(),
    weekStart: new Date(
      Math.floor((now.getTime() - 7 * 24 * HOUR_MS) / HOUR_MS) * HOUR_MS,
    ).toISOString(),
  };
}

export function usdFromCents(amount: string | null | undefined): number {
  const cents = Number(amount ?? '');
  return Number.isFinite(cents) ? cents / 100 : 0;
}

export function monthlyLimitUsd(limits: readonly LimitRow[]): number | null {
  const limit = limits.find(
    (l) =>
      l.scope.type === 'organization' &&
      l.period === 'monthly' &&
      l.is_enabled &&
      l.amount !== null &&
      l.currency === 'USD',
  );
  return limit ? usdFromCents(limit.amount) : null;
}

export function accountTotals(input: {
  now: Date;
  monthSpendUsd: number;
  asOf: string | null;
  limitUsd: number | null;
  budgetUsd: number | null;
  weekUsage: readonly UsageRow[];
  weekCost: readonly CostRow[];
}): AiAccountTotals {
  const ranges = accountRanges(input.now);
  const models = new Map<string, AiAccountModel>();
  const of = (name: string | null): AiAccountModel => {
    const model = name ?? NO_MODEL;
    let entry = models.get(model);
    if (!entry) {
      entry = { model, tokens: 0, requests: 0, spendUsd: 0 };
      models.set(model, entry);
    }
    return entry;
  };
  const week = {
    tokens: 0,
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    requests: 0,
    spendUsd: 0,
  };
  for (const { usage, group } of input.weekUsage) {
    const model = of(group.model);
    model.tokens += usage.total_tokens;
    model.requests += usage.requests ?? 0;
    week.tokens += usage.total_tokens;
    week.uncachedInputTokens += usage.uncached_input_tokens;
    week.cacheReadTokens += usage.cache_read_input_tokens;
    week.cacheWriteTokens +=
      usage.cache_creation.ephemeral_1h_input_tokens +
      usage.cache_creation.ephemeral_5m_input_tokens;
    week.outputTokens += usage.output_tokens;
    week.requests += usage.requests ?? 0;
  }
  for (const { cost, group } of input.weekCost) {
    const spend = usdFromCents(cost.amount);
    of(group.model).spendUsd += spend;
    week.spendUsd += spend;
  }
  return {
    asOf: input.asOf,
    month: {
      startsAt: ranges.monthStart,
      resetsAt: ranges.resetsAt,
      spendUsd: input.monthSpendUsd,
      limitUsd: input.limitUsd,
      budgetUsd: input.budgetUsd,
    },
    week: {
      startsAt: ranges.weekStart,
      ...week,
      models: [...models.values()].sort(
        (a, b) =>
          b.spendUsd - a.spendUsd ||
          b.tokens - a.tokens ||
          a.model.localeCompare(b.model),
      ),
    },
  };
}
