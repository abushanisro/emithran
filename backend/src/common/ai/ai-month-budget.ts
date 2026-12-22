export const AI_MONTH_BUDGET_SHARE = 0.9;

export function monthBudgetUsd(
  setting: number | null | undefined,
  accountLimitUsd: number | null,
): number | null {
  if (typeof setting === 'number' && Number.isFinite(setting) && setting > 0)
    return setting;
  if (
    accountLimitUsd === null ||
    !Number.isFinite(accountLimitUsd) ||
    accountLimitUsd <= 0
  )
    return null;
  return Math.round(accountLimitUsd * AI_MONTH_BUDGET_SHARE * 100) / 100;
}

export function monthStartOf(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface ReportedMonth {
  startsAt: string;
  spendUsd: number;
  asOf: string | null;
}

export function reportedSince(reported: ReportedMonth | null, now: Date): string | null {
  const month = monthStartOf(now);
  if (reported?.startsAt !== month.toISOString() || reported.asOf === null) return null;
  const asOf = Date.parse(reported.asOf);
  if (!Number.isFinite(asOf)) return null;
  return new Date(Math.max(asOf, month.getTime())).toISOString();
}

export function monthSpentUsd(input: {
  now: Date;
  ownMonthUsd: number;
  ownSinceReportUsd: number | null;
  reported: ReportedMonth | null;
}): number {
  const own = Math.max(0, input.ownMonthUsd);
  const reported = input.reported;
  if (reported?.startsAt !== monthStartOf(input.now).toISOString()) return own;
  const since =
    reportedSince(reported, input.now) !== null && input.ownSinceReportUsd !== null
      ? Math.max(0, input.ownSinceReportUsd)
      : 0;
  return Math.max(own, Math.max(0, reported.spendUsd) + since);
}
