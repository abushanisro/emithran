import {
  AI_MONTH_BUDGET_SHARE,
  monthBudgetUsd,
  monthSpentUsd,
  monthStartOf,
  reportedSince,
  type ReportedMonth,
} from './ai-month-budget';

const NOW = new Date('2026-11-30T12:00:00Z');
const november = (spendUsd: number, asOf: string | null): ReportedMonth => ({
  startsAt: '2026-11-01T00:00:00.000Z',
  spendUsd,
  asOf,
});

describe('the month and its budget', () => {
  it('starts at 00:00 UTC on the 1st', () => {
    expect(monthStartOf(NOW).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(monthStartOf(new Date('2026-12-31T23:59:59Z')).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it("is nine tenths of the account's limit, unless a budget is set outright", () => {
    expect(AI_MONTH_BUDGET_SHARE).toBe(0.9);
    expect(monthBudgetUsd(null, 20)).toBe(18);
    expect(monthBudgetUsd(undefined, 33.33)).toBe(30);
    expect(monthBudgetUsd(12.5, 20)).toBe(12.5);
    expect(monthBudgetUsd(50, null)).toBe(50);
  });

  it('is none when neither a budget nor a limit is known, and an empty setting is not a budget of nothing', () => {
    expect(monthBudgetUsd(null, null)).toBeNull();
    expect(monthBudgetUsd(0, null)).toBeNull();
    expect(monthBudgetUsd(0, 20)).toBe(18);
    expect(monthBudgetUsd(Number.NaN, 0)).toBeNull();
  });
});

describe('what has been spent this month', () => {
  it("is the deployment's own calls when Anthropic's figure has not been read", () => {
    expect(
      monthSpentUsd({
        now: NOW,
        ownMonthUsd: 4.2,
        ownSinceReportUsd: null,
        reported: null,
      }),
    ).toBe(4.2);
  });

  it("is Anthropic's figure plus the deployment's calls since that figure was complete", () => {
    expect(
      monthSpentUsd({
        now: NOW,
        ownMonthUsd: 4,
        ownSinceReportUsd: 2.5,
        reported: november(15, '2026-11-30T10:00:00Z'),
      }),
    ).toBe(17.5);
  });

  it("is never less than the deployment's own month, whatever Anthropic's figure says", () => {
    expect(
      monthSpentUsd({
        now: NOW,
        ownMonthUsd: 9,
        ownSinceReportUsd: 0.5,
        reported: november(3, '2026-11-30T10:00:00Z'),
      }),
    ).toBe(9);
  });

  it('adds nothing on top of a figure that does not say how far it is complete', () => {
    expect(reportedSince(november(15, null), NOW)).toBeNull();
    expect(
      monthSpentUsd({
        now: NOW,
        ownMonthUsd: 4,
        ownSinceReportUsd: null,
        reported: november(15, null),
      }),
    ).toBe(15);
  });

  it("does not use last month's figure once the month has turned", () => {
    const december = new Date('2026-12-01T00:05:00Z');
    expect(reportedSince(november(19.5, '2026-11-30T23:00:00Z'), december)).toBeNull();
    expect(
      monthSpentUsd({
        now: december,
        ownMonthUsd: 0.25,
        ownSinceReportUsd: null,
        reported: november(19.5, '2026-11-30T23:00:00Z'),
      }),
    ).toBe(0.25);
  });

  it("counts the deployment's calls from the start of the month when the figure was complete before it began", () => {
    const early: ReportedMonth = {
      startsAt: '2026-12-01T00:00:00.000Z',
      spendUsd: 0,
      asOf: '2026-11-30T23:10:00Z',
    };
    expect(reportedSince(early, new Date('2026-12-01T01:30:00Z'))).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });
});
