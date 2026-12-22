'use client';

import Link from 'next/link';
import { useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  budgetNote,
  cacheReadShare,
  callDetail,
  callTime,
  callUsd,
  callWhat,
  featureRows,
  historyTotals,
  modelName,
  resetDay,
  resetsIn,
  shareLabel,
  shareUsed,
  tokenCount,
  tokenShort,
  usageLevel,
  usd,
  usdLimit,
  wholePercent,
  type UsageLevel,
} from '@/lib/ai/usage';
import { useAiAccount, useAiCalls, useAiUsage } from '@/lib/api/hooks/useAiUsage';
import { useCostAnalytics } from '@/lib/api/hooks/useCostAnalytics';
import { useProjects } from '@/lib/api/hooks/useProjects';
import { money, percent } from '@/lib/dashboard/cost-analytics';
import { projectCosts, savingsFigure } from '@/lib/dashboard/project-costs';
import { useAuth } from '@/lib/providers/auth';

const CC_SLDS = new Set(['co', 'com', 'net', 'org', 'gov', 'edu']);

function orgFromEmail(email: string): string {
  const domain = email.split('@')[1] ?? '';
  const parts = domain.split('.');
  const sld = parts[parts.length - 2] ?? '';
  const company =
    (parts.length >= 3 && CC_SLDS.has(sld) ? parts[parts.length - 3] : sld || parts[0]) ??
    '';
  return company.charAt(0).toUpperCase() + company.slice(1);
}

const LEVEL_FILL: Record<UsageLevel, string> = {
  ok: 'linear-gradient(90deg, hsl(var(--primary)), hsl(173 66% 50%))',
  high: 'hsl(38 92% 50%)',
  critical: 'hsl(0 72% 51%)',
};

const calls = (n: number) => `${tokenCount(n)} ${n === 1 ? 'call' : 'calls'}`;
const requests = (n: number) => `${tokenCount(n)} ${n === 1 ? 'request' : 'requests'}`;

function AccountTile({
  label,
  value,
  note,
  title,
  share = null,
}: {
  label: string;
  value: string;
  note: string;
  title?: string;
  share?: number | null;
}) {
  return (
    <div className="bg-card px-3 py-2" title={title}>
      <p className="truncate text-[9px] uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <p className="mt-0.5 text-base font-semibold tabular-nums leading-tight text-foreground">
        {value}
      </p>
      <p className="text-[10px] leading-snug text-muted-foreground">{note}</p>
      {share !== null && (
        <div className="mt-1 h-0.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full"
            style={{
              width: `${share > 0 ? Math.max(share, 1.5) : 0}%`,
              background: LEVEL_FILL[usageLevel(share)],
            }}
          />
        </div>
      )}
    </div>
  );
}

const TILE_GRID =
  'grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4';
const HEADING =
  'mb-1.5 text-[9px] font-medium uppercase tracking-widest text-muted-foreground';

export function MithranAICreditsBar() {
  const [expanded, setExpanded] = useState(false);
  const { user } = useAuth();

  const orgName = user
    ? ((user.user_metadata?.organization as string | undefined) ??
      (user.user_metadata?.org_name as string | undefined) ??
      orgFromEmail(user.email ?? ''))
    : '—';

  const { data: usage, isError } = useAiUsage();
  const { data: account, isError: accountError } = useAiAccount();
  const { data: latestCalls, isError: callsError } = useAiCalls();
  const lastCall = latestCalls?.[0] ?? null;
  const claude = account?.configured ? account : null;
  const spendShare = claude?.month.limitUsd
    ? shareUsed(claude.month.spendUsd, claude.month.limitUsd)
    : null;
  const pausesAt = claude ? budgetNote(claude.month.budgetUsd) : null;
  const cacheShare = claude ? cacheReadShare(claude.week) : null;
  const analytics = useCostAnalytics({ enabled: expanded });
  const projectList = useProjects({ limit: 100 }, { enabled: expanded });
  const saving =
    analytics.data && projectList.data
      ? savingsFigure(
          analytics.data,
          projectCosts(analytics.data, projectList.data.projects),
        )
      : null;
  const savingMoney = (v: number) => money(v, analytics.data?.currency ?? 'USD', true);

  const used = usage?.organization.tokens ?? 0;
  const limit = usage?.organization.dailyLimit ?? 0;
  const share = usage ? shareUsed(used, limit) : 0;
  const level = usageLevel(share);
  const remaining = Math.max(limit - used, 0);
  const features = usage ? featureRows(usage) : [];
  const month = usage ? historyTotals(usage) : null;
  const ownShare = usage
    ? shareUsed(usage.user.tokensEverywhere, usage.user.dailyLimit)
    : 0;

  return (
    <Popover open={expanded} onOpenChange={setExpanded}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-expanded={expanded}
          className="flex h-8 items-center gap-3 rounded-md px-2 cursor-pointer hover:bg-muted transition-colors"
        >
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-[10px] font-bold tracking-[0.18em] uppercase text-primary">
              EMITHRAN AI
            </span>
            <span className="hidden 2xl:inline text-[10px] text-muted-foreground/40">
              ·
            </span>
            <span className="hidden 2xl:inline text-[10px] text-muted-foreground">
              {orgName}
            </span>
          </div>

          {claude ? (
            <div className="hidden min-[1440px]:flex items-center gap-2.5 w-48">
              <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-muted">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${spendShare !== null && claude.month.spendUsd > 0 ? Math.max(spendShare, 1.5) : 0}%`,
                    background: LEVEL_FILL[usageLevel(spendShare ?? 0)],
                  }}
                />
              </div>
              <span className="text-[10px] tabular-nums text-muted-foreground whitespace-nowrap">
                {claude.month.limitUsd
                  ? `${usd(claude.month.spendUsd)} / ${usdLimit(claude.month.limitUsd)} this month`
                  : `${usd(claude.month.spendUsd)} this month`}
              </span>
            </div>
          ) : (
            <div className="hidden min-[1440px]:flex items-center gap-2.5 w-48">
              <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-muted">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${used > 0 ? Math.max(share, 1.5) : 0}%`,
                    background: LEVEL_FILL[level],
                  }}
                />
              </div>
              <span className="text-[10px] tabular-nums text-muted-foreground whitespace-nowrap">
                {usage
                  ? `${tokenCount(used)} / ${tokenShort(limit)} tokens today`
                  : isError
                    ? 'Token usage not available'
                    : 'Reading token usage…'}
              </span>
            </div>
          )}

          {lastCall && (
            <span
              key={lastCall.id}
              title={`${callWhat(lastCall)} · ${callDetail(lastCall)}`}
              className="hidden 2xl:inline text-[10px] tabular-nums text-muted-foreground whitespace-nowrap animate-in fade-in duration-700"
            >
              Last call{' '}
              <span className="font-medium text-foreground">
                {tokenCount(lastCall.tokens)}
              </span>{' '}
              tokens · {callUsd(lastCall.costUsd)}
            </span>
          )}

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-[10px] text-muted-foreground/50 select-none">
              {expanded ? '▴' : '▾'}
            </span>
          </div>
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[min(36rem,calc(100vw-1rem))] max-h-[calc(100vh-5rem)] space-y-3 overflow-y-auto rounded-lg border-border bg-card p-3 shadow-xl"
      >
        {(claude !== null || accountError) && (
          <section aria-label="Claude account">
            <p className={HEADING}>Claude account · every organization</p>
            {claude ? (
              <div className={TILE_GRID}>
                <AccountTile
                  label="Spend this month"
                  value={usd(claude.month.spendUsd)}
                  share={spendShare}
                  {...(pausesAt
                    ? {
                        title: `The app stops calling the model once this month's spend reaches ${usdLimit(claude.month.budgetUsd ?? 0)}, a little before the account's limit, so nobody is cut off in the middle of a request. It starts again on ${resetDay(claude.month.resetsAt)} (UTC).`,
                      }
                    : {})}
                  note={[
                    claude.month.limitUsd && spendShare !== null
                      ? `${wholePercent(spendShare)} of ${usdLimit(claude.month.limitUsd)}`
                      : 'No limit known',
                    ...(pausesAt ? [pausesAt] : []),
                    `resets ${resetDay(claude.month.resetsAt)}`,
                  ].join(' · ')}
                />
                <AccountTile
                  label="Tokens, 7 days"
                  value={tokenShort(claude.week.tokens)}
                  note={requests(claude.week.requests)}
                />
                <AccountTile
                  label="Prompt caching"
                  value={cacheShare === null ? '—' : wholePercent(cacheShare)}
                  note="input read from cache · 7 days"
                />
                <AccountTile
                  label="Spend, 7 days"
                  value={usd(claude.week.spendUsd)}
                  note={`${tokenShort(claude.week.outputTokens)} output tokens`}
                />
              </div>
            ) : (
              <p className="rounded-md border border-border px-3 py-2 text-[11px] text-muted-foreground">
                The Claude account's figures are not available right now. They are tried
                again every few minutes.
              </p>
            )}
          </section>
        )}

        <section aria-label="Tokens">
          <p className={HEADING}>Tokens{user ? ` · ${orgName}` : ''}</p>
          <div className={TILE_GRID}>
            <AccountTile
              label="Used today"
              value={usage ? tokenCount(used) : '—'}
              share={usage ? share : null}
              note={
                usage
                  ? `${shareLabel(share)} of ${tokenShort(limit)} · ${calls(usage.organization.calls)}`
                  : 'tokens'
              }
              {...(usage && {
                title: `${tokenCount(usage.organization.inputTokens)} in · ${tokenCount(usage.organization.outputTokens)} out`,
              })}
            />
            <AccountTile
              label="Remaining today"
              value={usage ? tokenCount(remaining) : '—'}
              note={usage ? `resets ${resetsIn(usage.resetsAt, new Date())}` : 'tokens'}
              title="The daily allowance starts again at 00:00 UTC"
            />
            <AccountTile
              label="Your own today"
              value={usage ? tokenCount(usage.user.tokensEverywhere) : '—'}
              share={usage ? ownShare : null}
              note={
                usage
                  ? `${shareLabel(ownShare)} of ${tokenShort(usage.user.dailyLimit)}`
                  : 'tokens'
              }
            />
            <AccountTile
              label="Last 30 days"
              value={month ? tokenCount(month.tokens) : '—'}
              note={month ? calls(month.calls) : 'tokens'}
            />
          </div>
        </section>

        <section aria-label="Your latest AI calls">
          <p className={HEADING}>
            Your latest calls · each is listed the moment it finishes
          </p>
          {latestCalls && latestCalls.length > 0 ? (
            <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
              {latestCalls.map((call) => (
                <li
                  key={call.id}
                  title={`${call.model ? `${modelName(call.model)} · ` : ''}${callDetail(call)}`}
                  className="flex items-center gap-2 px-3 py-1.5 text-[11px]"
                >
                  <span className="w-[4.5rem] shrink-0 tabular-nums text-muted-foreground">
                    {callTime(call.calledAt, new Date())}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {callWhat(call)}
                    {call.model ? (
                      <span className="text-muted-foreground">
                        {' '}
                        · {modelName(call.model).replace(/^Claude /, '')}
                      </span>
                    ) : null}
                  </span>
                  <span className="hidden w-28 shrink-0 text-right tabular-nums text-muted-foreground sm:inline">
                    {tokenCount(call.tokens - call.outputTokens)} in ·{' '}
                    {tokenCount(call.outputTokens)} out
                  </span>
                  <span className="w-14 shrink-0 text-right tabular-nums text-foreground">
                    {tokenCount(call.tokens)}
                  </span>
                  <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground">
                    {callUsd(call.costUsd)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-md border border-border px-3 py-2 text-[11px] text-muted-foreground">
              {callsError
                ? 'Your calls could not be read.'
                : latestCalls
                  ? 'No AI call yet. Each one is listed here the moment it finishes.'
                  : 'Reading your calls…'}
            </p>
          )}
        </section>

        <section aria-label="Tokens today by feature">
          <p className={HEADING}>Today by feature</p>
          {usage ? (
            <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
              {features.map(
                ({
                  feature,
                  label,
                  tokens,
                  calls: featureCalls,
                  share: featureShare,
                }) => (
                  <li
                    key={feature}
                    className="flex items-center gap-3 px-3 py-1.5 text-[11px]"
                  >
                    <span className="w-28 shrink-0 text-foreground sm:w-40">{label}</span>
                    <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-primary/60"
                        style={{ width: `${used > 0 ? Math.round(featureShare) : 0}%` }}
                      />
                    </span>
                    <span className="w-16 shrink-0 text-right tabular-nums text-foreground">
                      {tokenCount(tokens)}
                    </span>
                    <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground">
                      {calls(featureCalls)}
                    </span>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <p className="rounded-md border border-border px-3 py-2 text-[11px] text-muted-foreground">
              {isError
                ? 'Token usage could not be read. It is tried again every few seconds.'
                : 'Reading token usage…'}
            </p>
          )}
        </section>

        <section
          aria-label="Cost savings"
          className="flex items-center gap-3 rounded-md border border-border px-3 py-2"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[9px] uppercase tracking-wider text-muted-foreground">
              Cost savings
            </p>
            {saving?.kind === 'target' ? (
              <p className="text-[11px] text-muted-foreground">
                <span
                  className={`mr-1.5 text-base font-semibold tabular-nums ${saving.amount >= 0 ? 'text-success' : 'text-destructive'}`}
                >
                  {saving.amount >= 0 ? '+' : '−'}
                  {savingMoney(Math.abs(saving.amount))}
                </span>
                {saving.share != null &&
                  `${percent(Math.abs(saving.share), 1)} ${saving.amount >= 0 ? 'under' : 'over'} target · `}
                {saving.projects} {saving.projects === 1 ? 'project' : 'projects'}
              </p>
            ) : saving?.kind === 'ask' ? (
              <p className="text-[11px] text-muted-foreground">
                <span className="mr-1.5 text-base font-semibold tabular-nums text-success">
                  {savingMoney(saving.amount)}
                </span>
                a year, ask prices above should-cost · {saving.parts}{' '}
                {saving.parts === 1 ? 'part' : 'parts'}
              </p>
            ) : saving?.kind === 'none' ? (
              <p className="text-[11px] text-muted-foreground">
                <span className="mr-1.5 text-base font-semibold text-muted-foreground">
                  Not set
                </span>
                Should-cost {savingMoney(saving.shouldCost)} a set. Add a target or ask
                prices.
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {analytics.isError || projectList.isError
                  ? 'Cost savings could not be read.'
                  : 'Reading cost savings…'}
              </p>
            )}
          </div>
          <Link
            href="/"
            onClick={() => {
              setExpanded(false);
            }}
            className="shrink-0 text-[11px] font-medium text-primary hover:underline"
          >
            Dashboard
          </Link>
        </section>
      </PopoverContent>
    </Popover>
  );
}
